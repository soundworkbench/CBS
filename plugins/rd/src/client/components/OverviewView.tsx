import { WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchSystemOverview } from '../api/workbenchApi';

let previous: string | undefined;
export function resetOverviewCacheForTest() { previous = undefined; }

export function OverviewView({ onToggleMobileNav }: { onToggleMobileNav?: () => void }) {
  const [markup, setMarkup] = useState(previous);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setError(false);
    try {
      const result = await fetchSystemOverview();
      if (current !== generation.current) return;
      if (typeof result?.html !== 'string' || !result.html.trim()) throw new Error('Invalid content');
      previous = result.html;
      setMarkup(previous);
    } catch {
      if (current === generation.current) setError(true);
    }
  }, []);
  useEffect(() => {
    if (!previous) void load();
    return () => { generation.current += 1; };
  }, [load]);
  return (
    <main className="ops-content">
      <WorkbenchPageHeader title="模块说明" actions={
        onToggleMobileNav && <button onClick={onToggleMobileNav}>导航</button>
      } />
      {error ? <div role="alert">模块说明加载失败，模块说明返回内容无效<button onClick={load}>重试</button></div>
        : markup ? <iframe title="研发工作台模块说明" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer" srcDoc={markup} /> : <span>加载中</span>}
    </main>
  );
}
