import { WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  useHasAccessControlProvider,
  useWorkbenchCapabilities,
} from '../access-control/AccessControlContext';
import { fetchSystemOverview, PlmApiError } from '../api/workbenchApi';
import { useViewer } from '../viewer';

const BLUEPRINT_STYLE_ID = 'swb-rd-blueprint-styles';

export const OVERVIEW_BLUEPRINT_CSS = `
.rd-blueprint-page,
.sw-rd-root .rd-blueprint-page,
.cry-rd-root .rd-blueprint-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  flex: 1 1 auto;
  min-height: calc(100vh - 72px);
  color: var(--foreground);
}
.rd-blueprint-actions,
.sw-rd-root .rd-blueprint-actions,
.cry-rd-root .rd-blueprint-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.rd-blueprint-frame,
.sw-rd-root .rd-blueprint-frame,
.cry-rd-root .rd-blueprint-frame {
  width: 100%;
  flex: 1 1 auto;
  height: calc(100vh - 140px);
  min-height: calc(100vh - 140px);
  border: 0;
  border-radius: var(--radius-md, 8px);
  background: var(--card);
  display: block;
}
.rd-blueprint-alert,
.sw-rd-root .rd-blueprint-alert,
.cry-rd-root .rd-blueprint-alert {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  background: var(--card);
  color: var(--foreground);
}
.rd-blueprint-loading,
.sw-rd-root .rd-blueprint-loading,
.cry-rd-root .rd-blueprint-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
  padding: 24px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  background: var(--card);
  color: var(--muted-foreground);
  font-size: 13px;
}
`;

function ensureBlueprintStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(BLUEPRINT_STYLE_ID);
  if (existing) {
    if (existing.textContent !== OVERVIEW_BLUEPRINT_CSS) existing.textContent = OVERVIEW_BLUEPRINT_CSS;
    return;
  }
  const style = document.createElement('style');
  style.id = BLUEPRINT_STYLE_ID;
  style.textContent = OVERVIEW_BLUEPRINT_CSS;
  document.head.appendChild(style);
}

let cachedBlueprint: { key: string; html: string } | null = null;
export function resetOverviewCacheForTest() {
  cachedBlueprint = null;
}

export interface OverviewViewProps {
  onToggleMobileNav?: () => void;
  onBack?: () => void;
  userId?: string | number;
  canViewBlueprint?: boolean;
}

function readCachedBlueprint(key: string | undefined, denied: boolean): string | undefined {
  if (!key || denied) return undefined;
  return cachedBlueprint?.key === key ? cachedBlueprint.html : undefined;
}

function isForbiddenBlueprintError(err: unknown): boolean {
  if (err instanceof PlmApiError) {
    return err.status === 403 || err.code === 'FORBIDDEN_BLUEPRINT_ROLE';
  }
  if (err && typeof err === 'object') {
    const rec = err as {
      status?: unknown;
      code?: unknown;
      response?: { status?: unknown; data?: { code?: unknown; error?: { code?: unknown } } };
    };
    const status = Number(rec.status ?? rec.response?.status ?? 0);
    const code = String(
      rec.code ?? rec.response?.data?.code ?? rec.response?.data?.error?.code ?? '',
    );
    return status === 403 || code === 'FORBIDDEN_BLUEPRINT_ROLE';
  }
  return false;
}

export function OverviewView({
  onToggleMobileNav,
  onBack,
  userId,
  canViewBlueprint,
}: OverviewViewProps) {
  const viewer = useViewer();
  const hasAccessProvider = useHasAccessControlProvider();
  const profile = useWorkbenchCapabilities();

  const rawSessionId =
    userId !== undefined && userId !== null && String(userId).trim() !== ''
      ? String(userId).trim()
      : viewer?.viewerKey?.trim() || profile.userId?.trim() || '';
  const sessionKey = rawSessionId || undefined;

  const waitingForProfile = canViewBlueprint === undefined && hasAccessProvider && profile.loading;
  const explicitlyDenied =
    canViewBlueprint === false ||
    (canViewBlueprint === undefined &&
      hasAccessProvider &&
      profile.loaded &&
      !profile.capabilities.canViewBlueprint);

  const [loaded, setLoaded] = useState<{ key: string | undefined; html?: string }>(() => ({
    key: sessionKey,
    html: readCachedBlueprint(sessionKey, explicitlyDenied),
  }));
  const [errorKind, setErrorKind] = useState<'none' | 'forbidden' | 'failed'>('none');
  const generation = useRef(0);

  useLayoutEffect(() => {
    ensureBlueprintStyles();
  }, []);

  const handleBack = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }
    if (typeof window !== 'undefined') {
      try {
        if (window.location.pathname !== '/plm/biz/overview') {
          window.history.pushState(window.history.state, '', '/plm/biz/overview');
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        }
      } catch {
        // ignore history restrictions in non-standard contexts
      }
    }
  }, [onBack]);

  const load = useCallback(async () => {
    if (explicitlyDenied || waitingForProfile) return;
    const current = ++generation.current;
    setErrorKind('none');
    try {
      const result = await fetchSystemOverview();
      if (current !== generation.current) return;
      const nestedHtml = (result as unknown as { data?: { html?: unknown } } | null)?.data?.html;
      const html =
        typeof result?.html === 'string'
          ? result.html
          : typeof nestedHtml === 'string'
            ? nestedHtml
            : '';
      if (!html.trim()) throw new Error('Invalid content');
      if (sessionKey) {
        cachedBlueprint = { key: sessionKey, html };
      }
      setLoaded({ key: sessionKey, html });
    } catch (err) {
      if (current !== generation.current) return;
      if (isForbiddenBlueprintError(err)) {
        if (!sessionKey || cachedBlueprint?.key === sessionKey) cachedBlueprint = null;
        setLoaded({ key: sessionKey, html: undefined });
        setErrorKind('forbidden');
      } else {
        setErrorKind('failed');
      }
    }
  }, [explicitlyDenied, waitingForProfile, sessionKey]);

  useEffect(() => {
    if (!viewer?.signal) return;
    const clear = () => {
      if (cachedBlueprint?.key === viewer.viewerKey) cachedBlueprint = null;
    };
    if (viewer.signal.aborted) {
      clear();
      return;
    }
    viewer.signal.addEventListener('abort', clear, { once: true });
    return () => viewer.signal.removeEventListener('abort', clear);
  }, [viewer]);

  useEffect(() => {
    if (cachedBlueprint && cachedBlueprint.key !== sessionKey) {
      cachedBlueprint = null;
    }
    if (explicitlyDenied) {
      cachedBlueprint = null;
      setLoaded({ key: sessionKey, html: undefined });
      setErrorKind('forbidden');
      return () => {
        generation.current += 1;
      };
    }
    if (waitingForProfile) {
      setErrorKind('none');
      return () => {
        generation.current += 1;
      };
    }
    const cached = readCachedBlueprint(sessionKey, false);
    if (cached) {
      setLoaded({ key: sessionKey, html: cached });
      setErrorKind('none');
      return () => {
        generation.current += 1;
      };
    }
    setLoaded({ key: sessionKey, html: undefined });
    void load();
    return () => {
      generation.current += 1;
    };
  }, [sessionKey, explicitlyDenied, waitingForProfile, load]);

  const isForbidden = explicitlyDenied || errorKind === 'forbidden';
  const markup = !isForbidden && loaded.key === sessionKey ? loaded.html : undefined;

  return (
    <main className="ops-content rd-blueprint-page">
      <WorkbenchPageHeader
        title="系统蓝图"
        actions={
          <div className="rd-blueprint-actions">
            <button
              type="button"
              className="cs-btn cs-btn--ghost rd-blueprint-back"
              data-action="blueprint-back"
              onClick={handleBack}
            >
              ← 返回产品工作台
            </button>
            {onToggleMobileNav && (
              <button type="button" className="cs-btn cs-btn--ghost" onClick={onToggleMobileNav}>
                导航
              </button>
            )}
          </div>
        }
      />
      {isForbidden ? (
        <div role="alert" className="rd-blueprint-alert">
          当前角色无权查看系统蓝图
        </div>
      ) : errorKind === 'failed' ? (
        <div role="alert" className="rd-blueprint-alert">
          系统蓝图加载失败，系统蓝图返回内容无效
          <button type="button" className="cs-btn cs-btn--ghost" onClick={load}>
            重试
          </button>
        </div>
      ) : markup ? (
        <iframe
          className="rd-blueprint-frame"
          title="产品工作台系统蓝图"
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          srcDoc={markup}
        />
      ) : (
        <div role="status" aria-live="polite" className="rd-blueprint-loading">
          正在加载系统蓝图…
        </div>
      )}
    </main>
  );
}
