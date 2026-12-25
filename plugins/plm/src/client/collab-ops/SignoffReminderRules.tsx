import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button, CollectionView, Switch, type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { requestAction } from '../api/workbenchApi';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { cardContainerStyle, COLLAB_BORDER } from './collabStyles';

interface Rule {
  departmentNotice?: { enabled: boolean; dry_run: boolean };
  taskAssignment?: boolean; taskDryRun?: boolean; immediate: boolean; daily: boolean;
  workdaysOnly: boolean; dry_run: boolean; version: number;
}
interface Log extends Rule {
  id: string; time: string; operator: string; trigger?: keyof typeof triggers;
  departmentCount?: number; departments?: string[]; subject?: string; summary?: string; suppressed?: number;
  queued?: number; missing_recipient_user_id?: number;
  pending: number; sent: number; skipped: number; failed: number; ecrNo?: string;
}
interface Settings { departmentEnabled?: boolean; taskEnabled?: boolean; enabled: boolean; rule: Rule; logs?: Log[] }
const labels = { immediate: '发起会签时提醒', daily: '定时催办（北京时间 09:00）', dry_run: '仅预演' };
const triggers = { immediate: '发起会签', daily: '定时催办', manual: '手动执行', department: '部门通告', delivery: '通告回执' };
const frequency = (workdaysOnly: boolean) => workdaysOnly ? '仅工作日' : '每日';
const optionRow: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 16 };
const optionLabel: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 8 };
const heading: React.CSSProperties = { margin: 0, fontWeight: 600, fontSize: 14 };

function logSummary(log: Log) {
  if (log.trigger === 'department') {
    return [log.ecrNo, log.subject, log.departmentCount + ' 个部门', log.departments?.join('、'), log.summary]
      .filter(Boolean).join(' · ');
  }
  if (log.trigger) {
    return [log.ecrNo, log.trigger !== 'delivery' && '待签 ' + log.pending,
      log.suppressed && (log.dry_run ? '预演回执 ' : '已抑制 ') + log.suppressed,
      log.queued && '排队中 ' + log.queued,
      log.missing_recipient_user_id && '未匹配账号 ' + log.missing_recipient_user_id,
      '发送 ' + log.sent, '跳过 ' + log.skipped, '失败 ' + log.failed].filter(Boolean).join(' · ');
  }
  const notice = log.departmentNotice;
  return '即时' + (log.immediate ? '开启' : '关闭') + ' · 定时' +
    (log.daily ? '开启（' + frequency(log.workdaysOnly ?? false) + '）' : '关闭') +
    (notice ? ' · 部门通告' + (notice.enabled ? '开启' : '关闭') + (notice.dry_run ? '（仅预演）' : '（允许发送）') : '');
}

export function SignoffReminderRules({ client }: { client: APIClientLike | null }) {
  const [state, setState] = useState<Settings>();
  const [draft, setDraft] = useState<Rule>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const logs = Array.isArray(state?.logs) ? state.logs : [];
  const notice = draft?.departmentNotice ?? { enabled: false, dry_run: true };
  async function load(mode: 'read' | 'save' | 'preview', signal?: AbortSignal) {
    setBusy(true);
    setMessage('');
    try {
      if (mode === 'preview') {
        const { data } = await requestAction<{ pending: number }>({
          client, action: 'plmEcrReminderRun', method: 'POST', data: { dry_run: true },
        });
        setMessage('待签 ' + data.pending + ' 个节点，本次未发送消息。');
      }
      const res = await requestAction<Settings>({ client, signal, ...(mode === 'save'
        ? { action: 'plmEcrReminderConfigure', method: 'POST' as const, data: draft }
        : { action: 'plmEcrReminderSettings' }) });
      if (signal?.aborted) return;
      setState(res.data);
      if (mode !== 'preview') setDraft({ ...res.data.rule, workdaysOnly: res.data.rule.workdaysOnly ?? true });
      if (mode === 'save') setMessage('催办规则已保存');
    } catch (err) {
      if (!signal?.aborted) setMessage(err instanceof Error ? err.message : '催办操作失败');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const logColumns = useMemo<readonly CollectionColumnOption<Log>[]>(() => [
    {
      key: 'time',
      label: '时间',
      width: 168,
      minWidth: 152,
      filter: true,
      filterValueGetter: (log) => new Date(log.time).toLocaleString('zh-CN'),
      render: (log) => new Date(log.time).toLocaleString('zh-CN'),
    },
    {
      key: 'operator',
      label: '操作人',
      width: 132,
      minWidth: 112,
      filter: true,
      filterValueGetter: (log) => log.operator,
      render: (log) => log.operator,
    },
    {
      key: 'trigger',
      label: '来源',
      width: 112,
      minWidth: 96,
      filter: true,
      filterValueGetter: (log) => (log.trigger ? triggers[log.trigger] : '配置更新'),
      render: (log) => (log.trigger ? triggers[log.trigger] : '配置更新'),
    },
    {
      key: 'mode',
      label: '模式',
      width: 100,
      minWidth: 88,
      filter: true,
      filterValueGetter: (log) => (log.dry_run ? '预演' : '受控发送'),
      render: (log) => (log.dry_run ? '预演' : '受控发送'),
    },
    {
      key: 'summary',
      label: '配置或执行结果',
      primary: true,
      minWidth: 220,
      filter: true,
      filterValueGetter: (log) => logSummary(log),
      render: (log) => logSummary(log),
    },
  ], []);

  useEffect(() => {
    const controller = new AbortController();
    void load('read', controller.signal);
    return () => controller.abort();
  }, [client]);

  return <section style={{ ...cardContainerStyle, minWidth: 0, padding: 20, borderRadius: 8, gap: 16, marginBottom: 16 }}>
    <h2 style={heading}>工程变更会签催办</h2>
    {state && draft && <>
      <p style={{ margin: 0 }}>{state.enabled ? '环境开关已开启，飞书发送受统一通知服务的预演和白名单设置控制。'
        : '环境开关已关闭，自动提醒暂停，仅可预演。'} 同一评审单的每个待签节点每天最多提醒一次。</p>
      <div style={optionRow}>
        {(['immediate', 'daily', 'dry_run'] as const).map(key => <label key={key} style={optionLabel}>
          <Switch aria-label={labels[key]} checked={draft[key]} disabled={busy}
            onCheckedChange={value => setDraft({ ...draft, [key]: value })} />{labels[key]}
        </label>)}
      </div>
      <fieldset disabled={busy || !draft.daily}
        style={{ minWidth: 0, margin: 0, border: COLLAB_BORDER, borderRadius: 8, padding: 12 }}>
        <legend style={{ padding: '0 4px', width: 'auto', margin: 0, fontSize: 'inherit' }}>催办频率</legend>
        <div style={optionRow}>
          {[true, false].map(workdaysOnly => <label key={frequency(workdaysOnly)} style={optionLabel}>
            <input type="radio" name="signoff-frequency" checked={draft.workdaysOnly === workdaysOnly}
              onChange={() => setDraft({ ...draft, workdaysOnly })} />
            {frequency(workdaysOnly)}
          </label>)}
        </div>
      </fieldset>
      <h3 style={heading}>工程变更签批后部门通告</h3>
      <div style={optionRow}>
        <label style={optionLabel}>
          <Switch aria-label="启用部门通告" checked={notice.enabled} disabled={busy}
            onCheckedChange={enabled => setDraft({ ...draft, departmentNotice: { ...notice, enabled } })} />启用
        </label>
        <label style={optionLabel}>
          <Switch aria-label="部门通告仅预演" checked={notice.dry_run} disabled={busy}
            onCheckedChange={dry_run => setDraft({ ...draft, departmentNotice: { ...notice, dry_run } })} />仅预演
        </label>
        <span>{!state.departmentEnabled ? '环境开关已关闭，仅记录预演'
          : !notice.enabled || notice.dry_run ? '全部会签通过后仅记录预演'
          : '全部会签通过后，向所选部门的在职绑定成员发送一次站内通告'}</span>
      </div>
      <h3 style={heading}>研发任务</h3>
      <div style={optionRow}>
        <label style={optionLabel}>
          <Switch aria-label="任务指派通知" checked={draft.taskAssignment === true} disabled={busy}
            onCheckedChange={taskAssignment => setDraft({ ...draft, taskAssignment })} />任务指派通知
        </label>
        <label style={optionLabel}>
          <Switch aria-label="任务指派仅预演" checked={draft.taskDryRun !== false} disabled={busy}
            onCheckedChange={taskDryRun => setDraft({ ...draft, taskDryRun })} />任务指派仅预演
        </label>
        <span>{state.taskEnabled ? '发送须通过直达白名单和实时卡片策略' : '任务通知环境开关已关闭，仅记录预演'}</span>
      </div>
      <div style={{ ...optionRow, gap: 8 }}>
        <Button disabled={busy} onClick={() => load('save')}>保存规则</Button>
        <Button disabled={busy} variant="outline" onClick={() => load('preview')}>预演未签催办</Button>
        <Button disabled={busy} variant="outline" onClick={() => load('read')}>刷新</Button>
      </div>
    </>}
    {message && <p role="status" style={{ margin: 0 }}>{message}</p>}
    {state && <>
      <h3 style={heading}>催办审计记录</h3>
      <CollectionView<Log>
        label="催办审计记录"
        items={logs}
        getItemId={(log) => log.id}
        columns={logColumns}
        modes={['list']}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        searchable={false}
        exportable
        emptyTitle="暂无记录"
      />
    </>}
  </section>;
}
