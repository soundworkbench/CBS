import React, { useEffect, useState } from 'react';
import { Button, DetailDrawer, Input, Select, StatusPill, Textarea, WorkbenchLoading } from '@soundworkbench/workbench-kit';
import type { QmsCapabilities } from '../../shared/capabilities';
import type { QmsRmaCase, QmsRmaSyncEvent } from '../../shared/rma';
import {
  backfillPlmQualityIssue, createRmaCase, escalateRmaToCapa, generateRmaExternalReport,
  getRmaCase, recordRmaStatusSync, updateRmaTeardown, type RmaAnalysis,
} from '../api';
import { formatIsoDateTime } from '../components/DecisionProofBlock';
import { useQmsRuntimeSettings } from '../useQmsRuntimeSettings';
import { RmaEvidence } from './RmaEvidence';
import { RmaRegistrationForm } from './RmaRegistrationForm';
import { RmaReport } from './RmaReport';
import { blameLabels, channelLabels, choices, errorMessage, eventLabels, severityLabels, statusLabels } from './rmaLabels';

interface DrawerProps {
  target: QmsRmaCase | 'create';
  capabilities: QmsCapabilities;
  close(): void;
  refresh(): void;
}

export function RmaDrawer({ target, capabilities, close, refresh }: DrawerProps) {
  const { rmaSla } = useQmsRuntimeSettings();
  const [item, setItem] = useState<QmsRmaCase>();
  const [events, setEvents] = useState<QmsRmaSyncEvent[]>([]);
  const [busy, setBusy] = useState(target !== 'create');
  const [awaitingVersion, setAwaitingVersion] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<RmaAnalysis>();
  const [rootCauseSummary, setCause] = useState('');
  const [preventiveAction, setAction] = useState('');
  const [summary, setSummary] = useState('');

  useEffect(() => {
    if (target === 'create') return;
    const controller = new AbortController();
    getRmaCase(target.id, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setItem(data.item);
      setEvents(data.syncEvents);
    }).catch(err => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [target]);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      setMessage(await action());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reloadAfterWrite(saved: QmsRmaCase) {
    setItem(saved);
    refresh();
    try {
      const data = await getRmaCase(saved.id);
      setEvents(data.syncEvents);
      if (data.item.rowVersion >= saved.rowVersion && (!saved.proofId || data.item.proofId === saved.proofId)) {
        setItem(data.item);
        setAwaitingVersion(false);
      }
    } catch {
      setError('操作已保存，最新进度暂不可用，请重新打开客诉');
    }
  }

  function detail(row: QmsRmaCase) {
    const { id, rowVersion, linkedCapaId } = row;
    const editable = capabilities.canManageInspections && !awaitingVersion && row.status !== 'closed';
    const analysis = draft ?? {
      status: row.status, blameCategory: row.blameCategory,
      teardownNotes: row.teardownNotes, evidenceMediaJson: row.evidenceMediaJson,
    };
    const states = choices(statusLabels).filter(({ value }) => {
      if (value === 'closed' || value === row.status) return true;
      if (row.proofId || value === 'report_ready') return false;
      return value !== 'capa_linked' || !!linkedCapaId;
    });

    return <div className="qms-form-stack">
      <div className="qms-section-box">
        <div className="qms-inline-row">
          {row.exProof && <StatusPill tone="danger">{row.plmExLocked ? 'PLM 防爆锁定 · 不可降级' : '防爆件 · 不可降级'}</StatusPill>}
          {channelLabels[row.sourceChannel]} · {severityLabels[row.severity]} · SLA {row.slaHours}h
        </div>
        <span>料号 {row.partCode} · 序列号 {row.serialNo || '—'} · 批次 {row.lotNo || '—'}</span>
        <span>受影响整机：{row.affectedProductsJson.join('、') || '暂无数据'}</span>
        <span className="qms-muted-text">响应截止 {formatIsoDateTime(row.slaDueAt)} UTC · 客户代号 {row.customerRef || '—'}</span>
      </div>
      <RmaEvidence items={analysis.evidenceMediaJson} onChange={editable && !busy
        ? evidenceMediaJson => setDraft({ ...analysis, evidenceMediaJson }) : undefined} />
      <section className="qms-section-box">
        <h3 className="qms-section-title">拆检分析</h3>
        <div className="qms-form-row-2">
          <div className="qms-field">归责定性
            <Select<QmsRmaCase['blameCategory']> label="归责定性" options={choices(blameLabels)} value={analysis.blameCategory}
              disabled={!editable || !!row.proofId || busy}
              onValueChange={blameCategory => setDraft({ ...analysis, blameCategory })} />
          </div>
          <div className="qms-field">处置状态
            <Select<QmsRmaCase['status']> label="处置状态" options={states} value={analysis.status} disabled={!editable || busy}
              onValueChange={status => setDraft({ ...analysis, status })} />
          </div>
        </div>
        <Textarea aria-label="拆检记录" placeholder="填写拆检记录" maxLength={4000} readOnly={!editable || busy}
          value={analysis.teardownNotes} onChange={e => setDraft({ ...analysis, teardownNotes: e.target.value })} />
        {editable && <div className="qms-inline-row">
          <Button disabled={!draft || busy} onClick={() => run(async () => {
            const result = await updateRmaTeardown({ id, rowVersion, ...analysis });
            setItem(result.item);
            setDraft(undefined);
            refresh();
            return '拆检与证据已保存';
          })}>{analysis.status === 'closed' ? '保存并结案' : '保存拆检'}</Button>
          {draft && <span className="qms-muted-text">请先保存再转纠正或签发报告</span>}
        </div>}
      </section>
      <div className="qms-inline-row">
        {linkedCapaId ? <span className="qms-code-mono">关联 CAPA · {row.linkedCapaCode}</span>
          : editable && <Button variant="outline" disabled={busy || !!draft} onClick={() => run(async () => {
            const result = await escalateRmaToCapa({ id, rowVersion });
            await reloadAfterWrite(result.item);
            return '已转入纠正预防';
          })}>一键转 8D/CAPA</Button>}
        {row.linkedPlmIssueCode && <>
          <span>研发缺陷 · {row.linkedPlmIssueCode}</span>
          {capabilities.canManageCapa && <Button variant="outline" disabled={busy || !linkedCapaId}
            title="请先关联并完成 CAPA 结案" onClick={() => run(async () => {
              const result = await backfillPlmQualityIssue(linkedCapaId!);
              return result.deferred ? '研发系统暂不可用，回填已延后，请稍后再试' : '已回填研发缺陷';
            })}>回填研发缺陷</Button>}
        </>}
      </div>
      {row.externalReportJson ? <RmaReport key={row.proofId} item={row} report={row.externalReportJson} />
        : editable && <section className="qms-section-box">
          <h3 className="qms-section-title">对外整改说明</h3>
          <span className="qms-muted-text">仅填写可对外公开的内容。签发后归责定性将锁定。</span>
          <Textarea aria-label="对外根因摘要" placeholder="对外根因摘要" maxLength={2000} value={rootCauseSummary}
            onChange={e => setCause(e.target.value)} />
          <Textarea aria-label="对外预防措施" placeholder="对外预防措施" maxLength={2000} value={preventiveAction}
            onChange={e => setAction(e.target.value)} />
          <Button variant="outline" disabled={busy || !!draft || !rootCauseSummary.trim() || !preventiveAction.trim()}
            onClick={() => run(async () => {
              const { report, proofId, proofCode } = await generateRmaExternalReport({
                id, rowVersion, rootCauseSummary, preventiveAction,
              });
              setCause('');
              setAction('');
              setAwaitingVersion(true);
              await reloadAfterWrite({ ...row, externalReportJson: report, proofId, proofCode,
                status: 'report_ready' });
              return '对外报告已签发';
            })}>生成脱敏对外报告</Button>
        </section>}
      <section className="qms-section-box">
        <h3 className="qms-section-title">状态同步时间线</h3>
        {capabilities.canManageInspections && <div className="qms-inline-row">
          <Input aria-label="售后进度" placeholder="填写售后进度" value={summary} maxLength={500} disabled={busy}
            onChange={e => setSummary(e.target.value)} />
          <Button variant="outline" disabled={busy || !summary.trim()} onClick={() => run(async () => {
            const result = await recordRmaStatusSync({ id, summary: summary.trim() });
            setEvents(previous => [...previous, result.item]);
            setSummary('');
            return '已记录售后进度';
          })}>回传售后进度</Button>
        </div>}
        {!events.length && <span className="qms-muted-text">暂无同步记录</span>}
        {events.map(event => <div key={event.id}>
          <div>{eventLabels[event.eventType]} · {event.summary}</div>
          <span className="qms-muted-text">{formatIsoDateTime(event.createdAt)} UTC · {event.actorName}</span>
        </div>)}
      </section>
    </div>;
  }

  return <DetailDrawer open size="lg" onOpenChange={open => { if (!open && (!busy || (!item && target !== 'create'))) close(); }}
    dirty={!!draft || !!summary || !!rootCauseSummary || !!preventiveAction}
    title={item?.title ?? (target === 'create' ? '登记客诉' : target.title)}
    code={item?.rmaCode} status={item && <StatusPill>{statusLabels[item.status]}</StatusPill>}
    footer={error ? <span role="alert">{error}</span> : message && <span role="status">{message}</span>}>
    {item ? detail(item) : target === 'create' && capabilities.canManageInspections
      ? <RmaRegistrationForm busy={busy} sla={rmaSla} submit={data => run(async () => {
          const result = await createRmaCase(data);
          await reloadAfterWrite(result.item);
          return '客诉登记成功';
        })} />
      : busy && <WorkbenchLoading message="正在读取客诉…" />}
  </DetailDrawer>;
}
