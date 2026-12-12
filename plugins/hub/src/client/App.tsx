import { pageIdentity } from "./lib/page-identity.js";
import React, { useState } from 'react';
import { cn } from '@soundworkbench/workbench-kit';
import { RefreshCw, Search } from 'lucide-react';
import { findEntries } from '../shared/directory.js';
import type { WorkspaceMode } from '../shared/types.js';
import { useHubData } from './lib/use-hub-data.js';
import { LoginScreen } from './components/AuthScreens.js';
import organization from '../../../../org/default/organization.json';

type Props = {
  hostRoute?: boolean; hostUserId?: number | string; embeddedMode?: WorkspaceMode;
  hostLocation?: string; navigateHost?: (path: string) => void;
  identityStamp?: number; shellClient?: unknown; inShell?: boolean; inInsetShell?: boolean;
};

export function App({ identityStamp, hostRoute, hostUserId, embeddedMode, hostLocation, navigateHost }: Props) {
  const [filter, setFilter] = useState('');
  const url = new URL(hostLocation ?? '/hub', 'https://example.org');
  const mode = embeddedMode ?? (url.pathname === '/hub/build' ? 'build' : 'run');
  const state = useHubData(Boolean(hostRoute), false, hostUserId, hostLocation);
  const { authState, summary, buildData, displayAllowed, retry } = state;
  if (authState.status === 'unauthenticated') return <LoginScreen />;
  if (!displayAllowed || (identityStamp != null && identityStamp !== pageIdentity())) return null;
  if (authState.status === 'forbidden') return <div role="alert">无权访问</div>;
  if (authState.status === 'failed') return <button onClick={() => retry('session')}>重新验证</button>;
  if (authState.status !== 'authenticated') return <div role="status">正在验证登录状态…</div>;
  const entries = summary?.entries ?? [];
  const selected = url.searchParams.get('module');
  const visible = filter.trim() ? findEntries(entries, filter) : entries.filter(item => !selected || item.id === selected);
  const missing = !summary ? 'summary' : mode === 'build' && !buildData ? 'build' : null;
  const phase = missing === 'build' ? state.buildPhase : state.summaryPhase;
  return <section className="hub-panel">
    <div className="hub-actions">
      <strong>{organization.shortName} · 经营工作台</strong>
      {navigateHost && <nav aria-label="视图">
        <button aria-pressed={mode === 'run'} onClick={() => navigateHost('/hub')}>经营总览</button>
        <button aria-pressed={mode === 'build'} onClick={() => navigateHost('/hub/build')}>建设总览</button>
      </nav>}
      <button onClick={state.refresh}><RefreshCw size={14} /> 刷新</button>
    </div>
    <label><Search size={16} /><input type="search" placeholder="搜索模块或分组" aria-label="搜索"
      value={filter} onChange={event => setFilter(event.target.value)} /></label>
    {missing ? <div role="status">{phase === 'forbidden' ? '无权查看' :
      phase === 'failed' ? <button onClick={() => retry(missing)}>重试</button> : '加载中…'}</div> :
      <div className="hub-grid">{visible.length === 0 ? '没有匹配的模块' : visible.map(entry =>
        <article key={entry.id} className={cn('hub-card', selected === entry.id && 'is-selected')}>
          <small>{entry.group}</small><h3>{entry.name}</h3>
          {mode === 'build' && <span>{buildData?.stages[entry.id] ?? '未设置'}</span>}
        </article>)}</div>}
  </section>;
}
