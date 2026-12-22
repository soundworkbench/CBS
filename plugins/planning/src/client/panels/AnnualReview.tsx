import { PlanningStatus } from '../ui/status';
import { Ledger } from '../ui/ledger';
import React, { useId, useState } from 'react';
import {
  Select, Alert, EmptyState, Textarea, Button, FormSection,
  Dialog, DialogPortal, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose,
} from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import type { AnnualOperation, AnnualView, ReviewSummary } from '../../shared/annual-review';
import { DataState, errorMessage, useData, usePlanningApi } from '../api';
import { ChapterLedger } from '../ui/grid';
import { Label } from '../ui/label';
import { useDialogReturnFocus } from '../ui/use-dialog-return-focus';

export const annualStatusLabels = { draft: '草稿', in_review: '评审中', locked: '已锁定发布' };
const actions = { submit: '提交评审', return: '退回草稿', approve: '批准发布', reopen: '受控重开' };
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const money = (value: number | null) => value === null ? '待核' : value.toLocaleString('zh-CN', { maximumFractionDigits: 6 });

function ReviewDetails({ summary }: { summary: ReviewSummary }) {
  return <>
    {summary.checks.length > 0 && <ul className="plan-checks" aria-label="规划自查">
      {summary.checks.map(({ id, title, result, summary: message, items }) => <li key={id}>
        <strong>{title}</strong> <PlanningStatus value={result} /><p>{message}</p>
        {items.length > 0 && <ul>{items.map(({ name, detail }, index) => <li key={index}>{name} · {detail}</li>)}</ul>}
      </li>)}
    </ul>}
    {summary.blockers.length > 0 && <Alert variant="destructive">
      <strong>阻断项</strong><ul>{summary.blockers.map(({ message }, index) => <li key={index}>{message}</li>)}</ul>
    </Alert>}
    {summary.redFlags.length > 0 && <details open>
      <summary>评审红牌项（{summary.redFlags.length}）</summary>
      <ul>{summary.redFlags.map(({ message }, index) => <li key={index}>{message}</li>)}</ul>
    </details>}
    {summary.differences.length > 0 && <details open>
      <summary>跨线目标对账（万元）</summary>
      <div className="plan-numeric-table"><Ledger label="跨线目标对账"
        facet={{ label: '年度', value: row => String(row.year) }} rows={summary.differences}
        rowKey={row => row.line + ':' + row.year} columns={[
          { key: 'name', header: '单元', cell: row => row.name },
          { key: 'year', header: '年度', cell: row => row.year },
          { key: 'target', header: '达标目标', cell: row => money(row.target) },
          { key: 'total', header: '合计', cell: row => money(row.total) },
          { key: 'difference', header: '差额', cell: row => money(row.difference) },
        ]} /></div>
    </details>}
  </>;
}

function TransitionDialog({ line, state, operation, container, close, onApplied }: {
  line: string; state: AnnualView; operation: AnnualOperation; container: HTMLElement; close(): void; onApplied(): void;
}) {
  const onCloseAutoFocus = useDialogReturnFocus();
  const api = usePlanningApi();
  const preflight = useData('annualPreflight', { line }, operation === 'submit');
  const reasonLabel = useId();
  const [reason, setReason] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState<ReviewSummary>();
  const needsReason = operation === 'return' || operation === 'reopen';
  const summary = blocked ?? preflight.data?.summary;
  const cannotSubmit = operation === 'submit' && (!preflight.data || Boolean(summary?.blockers.length));
  const run = async () => {
    setWorking(true);
    setError('');
    try {
      const result = await api('annualTransition', { line, revision: preflight.data?.revision ?? state.revision, operation,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (result.applied) onApplied();
      else setBlocked(result.summary);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking(false);
    }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && !working) close(); }}>
    <DialogPortal container={container}>
      <DialogContent showCloseButton={!working} aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{actions[operation]}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); void run(); }}>
          {operation === 'submit' && <DataState load={preflight}>{() => summary && <ReviewDetails summary={summary} />}</DataState>}
          {operation === 'approve' && <p>批准后将生成版本 {state.version + 1}，锁定本次提交的规划正文。</p>}
          {needsReason && <FormSection title={operation === 'return' ? '退回说明' : '变更说明'}>
            <Label htmlFor={reasonLabel}>{operation === 'return' ? '退回理由' : '变更原因'}</Label>
            <Textarea id={reasonLabel} required maxLength={2000} rows={4} value={reason} disabled={working}
              onChange={(event) => setReason(event.target.value)} />
          </FormSection>}
          {error && <Alert variant="destructive">{error}</Alert>}
          <DialogFooter className="plan-controls">
            <DialogClose asChild><Button variant="outline" disabled={working}>关闭</Button></DialogClose>
            <Button size="sm" variant="default" type="submit" disabled={working || cannotSubmit || (needsReason && !reason.trim())}>
              {working ? '正在处理…' : actions[operation]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

function ReleaseDetail({ line, release }: { line: string; release: string }) {
  const load = useData('annualRelease', { line, id: release });
  const [section, setSection] = useState('');
  return <DataState load={load}>{(snapshot) => {
    const chapters = snapshot.content.chapters;
    const chapter = chapters.find(({ number }) => number === section) ?? chapters[0];
    return <>
      <p>版本 {snapshot.version} · {date(snapshot.at)} · {snapshot.actor}</p>
      <p className="plan-review-digest">SHA-256 <code>{snapshot.sha256}</code></p>
      {chapter && <div>快照章节 <Select label="快照章节" value={chapter.number} onValueChange={(next) => setSection(next)}
        options={chapters.map(({ number, title }) => ({ value: number, label: number + ' ' + title }))} /></div>}
      {chapter?.tables.map((table) => <ChapterLedger key={chapter.number + ':' + table.index} name={table.name} table={table} wrap />)}
      {snapshot.content.documents.map((doc) => <details key={doc.key}><summary>{doc.title}</summary>
        <div className="plan-guidance">{doc.markdown}</div></details>)}
    </>;
  }}</DataState>;
}

function ReleaseDialog({ line, container, close }: { line: string; container: HTMLElement; close(): void }) {
  const onCloseAutoFocus = useDialogReturnFocus();
  const load = useData('annualReleases', { line });
  const [release, setRelease] = useState('');
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPortal container={container}>
      <DialogContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>年度发布历史</DialogTitle>
        </DialogHeader>
        <DataState load={load}>{(releases) => {
          const id = release || releases[0]?.id;
          return id ? <>
            <div>发布版本 <Select label="发布版本" value={id} onValueChange={(next) => setRelease(next)}
              options={releases.map(item => ({ value: item.id, label: '版本 ' + item.version + ' · ' + date(item.at) }))} /></div>
            <ReleaseDetail line={line} release={id} key={id} />
          </> : <EmptyState title="暂无发布版本。" />;
        }}</DataState>
        <DialogFooter className="plan-controls"><DialogClose asChild><Button variant="outline">关闭</Button></DialogClose></DialogFooter>
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

export function AnnualReview({ line, container, onTransition, compact = false }: {
  line: string; container: HTMLElement; onTransition?(): void; compact?: boolean;
}) {
  const load = useData('annualState', { line });
  const [operation, setOperation] = useState<AnnualOperation>();
  const [history, setHistory] = useState(false);
  return <DataState load={load}>{(state) => {
    const status = <>
      <PlanningStatus value={annualStatusLabels[state.status]} />
      {state.version > 0 && <span>已发布版本 {state.version}</span>}
    </>;
    const tools = <>
      {state.canSubmit && <Button size="sm" variant="default" onClick={() => setOperation('submit')}>{actions.submit}</Button>}
      {state.canReview && <>
        <Button size="sm" variant="outline" onClick={() => setOperation('return')}>{actions.return}</Button>
        <Button size="sm" variant="default" onClick={() => setOperation('approve')}>{actions.approve}</Button>
      </>}
      {state.canReopen && <Button size="sm" variant="outline" onClick={() => setOperation('reopen')}>{actions.reopen}</Button>}
    </>;
    const historyButton = <Button size="sm" variant="outline" onClick={() => setHistory(true)}>发布历史</Button>;
    const details = <>
      {state.reason && <p className="plan-muted">流转原因 · {state.reason}</p>}
      {state.status === 'in_review' && state.summary && <ReviewDetails summary={state.summary} />}
    </>;
    return <>
      {compact ? <section className="plan-annual-bar" aria-label="年度规划状态">
        <div className="plan-controls"><strong>年度规划状态</strong>{status}</div>
        <div className="plan-controls">{tools}{historyButton}</div>
        {(state.reason || (state.status === 'in_review' && state.summary)) &&
          <details><summary>查看评审详情</summary>{details}</details>}
      </section> : <Card title="年度规划状态" actions={historyButton}>
        <div className="plan-controls">{status}{tools}</div>
        {details}
      </Card>}
      {operation && <TransitionDialog line={line} state={state} operation={operation} container={container}
        close={() => setOperation(undefined)} onApplied={() => { setOperation(undefined); load.reload(); onTransition?.(); }} />}
      {history && <ReleaseDialog line={line} container={container} close={() => setHistory(false)} />}
    </>;
  }}</DataState>;
}
