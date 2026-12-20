import React, { useEffect, useState } from 'react';
import { Button, WorkbenchPagination } from '@soundworkbench/workbench-kit';
import type { QmsControlledDoc } from '../../shared/compliance';
import { QmsClientApiError } from '../api';

export const levelLabels: Record<QmsControlledDoc['docLevel'], string> = {
  manual: '质量手册', procedure: '程序文件', sop_sip: 'SOP-SIP', form_template: '表单模板',
};
export const numeric = 'qms-col-numeric qms-code-mono tabular-nums';
export const pageSize = 20;

export function options<T extends string>(values: readonly T[], labels: Record<T, string>) {
  return values.map(value => ({ value, label: labels[value] }));
}

export function pagination(page: number, total: number, change: (page: number) => void) {
  return <WorkbenchPagination label="列表分页" previous="上一页" next="下一页"
    offset={(page - 1) * pageSize} pageSize={pageSize} total={total}
    nextOffset={page * pageSize < total ? page * pageSize : null}
    onChange={offset => change(offset / pageSize + 1)} />;
}

export function detailColumn(label: string, code: string, open: () => void) {
  return <span className={numeric}>
    <Button data-open-detail="" aria-label={label} variant="link" className="qms-code-mono" size="sm" onClick={open}>
      {code}
    </Button>
  </span>;
}

export function openRow(event: React.MouseEvent<HTMLDivElement>) {
  const target = event.target;
  if (!(target instanceof Element) || target.closest('button, a')) return;
  target.closest('tbody tr')?.querySelector<HTMLButtonElement>('button[data-open-detail]')?.click();
}

function message(error: unknown) {
  if (error instanceof QmsClientApiError) {
    if (error.code === 'PACK_DISABLED') return '迎审资料包未启用，资料已隔离。';
    if (error.status === 403) return '当前账号无权执行此操作。';
    if (error.code === 'VERSION_CONFLICT') return '记录已更新，请刷新列表后重新打开。';
    if (error.code === 'ALREADY_ESCALATED') return '已转入 CAPA，请刷新列表。';
    if (error.status === 409) return '记录重复或状态已变化，请核对后重试。';
    if (error.status === 400) return '请核对必填项、编号和输入长度。';
  }
  return '请求未能完成，请稍后重试。';
}

export function useComplianceQuery<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; revision: number; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ load, revision, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ load, revision, error: message(error) });
    });
    return () => controller.abort();
  }, [load, revision]);
  const current = result?.load === load && result.revision === revision ? result : undefined;
  return { data: current?.data, error: current?.error, loading: !current, reload: () => setRevision(n => n + 1) };
}

export function useComplianceWrite() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(write: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await write();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

export function ReadState({ error, reload }: { error?: string; reload(): void }) {
  return error ? <div role="alert">{error}<Button variant="link" onClick={reload}>重新加载</Button></div>
    : <div role="status">正在加载…</div>;
}
