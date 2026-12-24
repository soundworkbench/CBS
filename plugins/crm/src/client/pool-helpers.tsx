import React, { useEffect, useState } from 'react';
import { WorkbenchError, WorkbenchLoading, WorkbenchPagination } from '@soundworkbench/workbench-kit/patterns';
import type { PoolEvent } from '../shared/pool-domain';
import { CrmApiError } from './api';

export const EVENT_LABELS: Record<PoolEvent, string> = {
  enter: '自动入池', return: '主动退回', force: '强制入池', claim: '认领',
  assign: '定向指派', blocked: '规则拦截', release: '移出公海', remind: '温柔提醒',
};

export const poolError = (error: unknown) => error instanceof CrmApiError ? error.message : '操作未完成，请稍后重试。';

// Keep results paired with their request, including during the render before effect cleanup.
export function usePoolRead<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; revision: number; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(data => {
      if (!signal.aborted) setResult({ load, revision, data });
    }, error => {
      if (!signal.aborted) setResult({ load, revision, error: poolError(error) });
    });
    return () => controller.abort();
  }, [load, revision]);
  const current = result?.load === load && result.revision === revision ? result : undefined;
  const reload = () => refresh(n => n + 1);
  const status = current?.error
    ? <WorkbenchError message={current.error} retryLabel="重试" onRetry={reload} />
    : !current ? <WorkbenchLoading message="正在加载…" /> : null;
  return { data: current?.data, status, reload };
}

export function PoolPager({ page, pageSize, total, hasMore, change }: {
  page: number; pageSize: number; total?: number; hasMore?: boolean; change(page: number): void;
}) {
  const more = total === undefined ? hasMore : page * pageSize < total;
  return <WorkbenchPagination label="翻页" previous="上一页" next="下一页" pageSize={pageSize}
    offset={(page - 1) * pageSize} total={total} nextOffset={more ? page * pageSize : null}
    onChange={offset => change(1 + offset / pageSize)} />;
}

export function Metrics({ items }: { items: [string, React.ReactNode][] }) {
  return <div className="sw-crm-pool-metrics">
    {items.map(([label, value]) => <div key={label} className="sw-crm-metric-tile">
      <span className="sw-crm-cell-sub">{label}</span><strong className="sw-crm-num">{value}</strong>
    </div>)}
  </div>;
}
