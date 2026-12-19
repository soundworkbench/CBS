import React, { useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Button, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit/patterns';
import { requestAction } from '../api/workbenchApi';

interface Rule { immediate: boolean; daily: boolean; workdaysOnly: boolean; dry_run: boolean; version: number }
interface Log extends Rule {
  id: string; time: string; operator: string; trigger?: 'immediate' | 'daily' | 'manual';
  pending: number; sent: number; skipped: number; failed: number; ecrNo?: string;
}
interface Settings { enabled: boolean; rule: Rule; logs?: Log[] }
const labels = { immediate: '发起会签时提醒', daily: '定时催办（北京时间 09:00）', dry_run: '仅预演' };
const triggers = { immediate: '发起会签', daily: '定时催办', manual: '手动执行' };
const frequency = (workdaysOnly: boolean) => workdaysOnly ? '仅工作日' : '每日';

export function SignoffReminderRules({ client }: { client: APIClientLike | null }) {
  const [state, setState] = useState<Settings>();
  const [draft, setDraft] = useState<Rule>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const logs = Array.isArray(state?.logs) ? state.logs : [];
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
  useEffect(() => {
    const controller = new AbortController();
    void load('read', controller.signal);
    return () => controller.abort();
  }, [client]);

  return <section className="grid min-w-0 gap-3 rounded-lg border p-4">
    <h2 className="font-semibold">工程变更会签催办</h2>
    {state && draft && <>
      <p>{state.enabled ? '环境开关已开启，实际发送仍需通过飞书直达白名单与实时卡片策略。'
        : '环境开关已关闭，自动提醒暂停，仅可预演。'} 同一评审单的每个待签节点每天最多提醒一次。</p>
      <div className="flex flex-wrap gap-4">
        {(['immediate', 'daily', 'dry_run'] as const).map(key => <label key={key} className="flex items-center gap-2">
          <Switch aria-label={labels[key]} checked={draft[key]} disabled={busy}
            onCheckedChange={value => setDraft({ ...draft, [key]: value })} />{labels[key]}
        </label>)}
      </div>
      <fieldset disabled={busy || !draft.daily}>
        <legend>催办频率</legend>
        <div className="flex flex-wrap gap-4">
          {[true, false].map(workdaysOnly => <label key={frequency(workdaysOnly)} className="flex items-center gap-2">
            <input type="radio" name="signoff-frequency" checked={draft.workdaysOnly === workdaysOnly}
              onChange={() => setDraft({ ...draft, workdaysOnly })} />
            {frequency(workdaysOnly)}
          </label>)}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => load('save')}>保存规则</Button>
        <Button disabled={busy} variant="outline" onClick={() => load('preview')}>预演未签催办</Button>
        <Button disabled={busy} variant="outline" onClick={() => load('read')}>刷新</Button>
      </div>
    </>}
    {message && <p role="status">{message}</p>}
    {state && <div style={{ maxHeight: 320, overflow: 'auto' }}>
      <h3>催办审计记录</h3>
      <Table><TableHeader><TableRow>
        {['时间', '操作人', '来源', '模式', '配置或执行结果'].map(title => <TableHead key={title}>{title}</TableHead>)}
      </TableRow></TableHeader><TableBody>
        {logs.map(log => <TableRow key={log.id}>
          <TableCell>{new Date(log.time).toLocaleString('zh-CN')}</TableCell>
          <TableCell>{log.operator}</TableCell>
          <TableCell>{log.trigger ? triggers[log.trigger] : '配置更新'}</TableCell>
          <TableCell>{log.dry_run ? '预演' : '受控发送'}</TableCell>
          <TableCell>{log.trigger
            ? [log.ecrNo, '待签 ' + log.pending, '发送 ' + log.sent, '跳过 ' + log.skipped, '失败 ' + log.failed].filter(Boolean).join(' · ')
            : '即时' + (log.immediate ? '开启' : '关闭') + ' · 定时' +
              (log.daily ? '开启（' + frequency(log.workdaysOnly ?? false) + '）' : '关闭')}</TableCell>
        </TableRow>)}
      </TableBody></Table>
      {!logs.length && <p>暂无记录</p>}
    </div>}
  </section>;
}
