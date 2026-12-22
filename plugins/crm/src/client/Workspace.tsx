import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { WorkbenchEmpty, WorkbenchError, WorkbenchForbidden, WorkbenchLoading } from '@soundworkbench/workbench-kit/patterns';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { blueprintPath } from '../shared/shell-domain';

type PageState = 'loading' | 'empty' | 'forbidden' | 'error';
const noViewer = () => undefined;
const noSubscription = () => () => {};

export function WorkspaceState({ state, title, retry }: { state: PageState; title: string; retry(): void }) {
  if (state === 'loading') return <WorkbenchLoading message="正在核对销售工作台访问权限" />;
  if (state === 'forbidden') return <WorkbenchForbidden message="当前身份无权访问销售工作台" />;
  if (state === 'error') return <WorkbenchError message="暂时无法核对访问权限" retryLabel="重试" onRetry={retry} />;
  return <>
    <header className="flex items-center justify-between gap-4">
      <h1 className="text-xl font-semibold">{title}</h1>
      {title === '今日聚焦' && <a href={blueprintPath}>系统蓝图</a>}
    </header>
    <WorkbenchEmpty message={title + '正在规划中，暂未开放业务操作。'} />
  </>;
}

export function Workspace({ title, check }: { title: string; check(signal: AbortSignal): Promise<boolean> }) {
  const source = workbenchRegistry.viewerV1;
  const viewer = useSyncExternalStore(source?.subscribe ?? noSubscription, source?.getSnapshot ?? noViewer, noViewer);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ viewer: typeof viewer; state: PageState }>();
  useEffect(() => {
    if (source && !viewer?.isCurrent()) return;
    const request = new AbortController();
    const finish = (state: PageState) => {
      if (!request.signal.aborted && (!viewer || viewer.isCurrent())) setResult({ viewer, state });
    };
    check(request.signal).then(ok => finish(ok ? 'empty' : 'forbidden'), error => {
      finish([401, 403].includes(error?.response?.status) ? 'forbidden' : 'error');
    });
    return () => request.abort();
  }, [source, viewer, check, attempt]);
  const state = result && result.viewer === viewer && (!viewer || viewer.isCurrent()) ? result.state : 'loading';
  return <WorkspaceState state={state} title={title} retry={() => {
    setResult(undefined);
    setAttempt(n => n + 1);
  }} />;
}
