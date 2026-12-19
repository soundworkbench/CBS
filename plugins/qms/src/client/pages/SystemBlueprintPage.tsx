import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  WorkbenchDataCard,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { QMS_ROUTES } from '../../shared/shell-domain';
import { fetchQmsSystemBlueprint, QmsClientApiError } from '../api';

export const QMS_BLUEPRINT_IFRAME_SANDBOX =
  'allow-scripts allow-popups allow-popups-to-escape-sandbox' as const;

export interface SystemBlueprintPageProps {
  readonly onBack?: () => void;
  readonly fetcher?: (signal?: AbortSignal) => Promise<{ html: string }>;
}

export function SystemBlueprintPage({
  onBack,
  fetcher = fetchQmsSystemBlueprint,
}: SystemBlueprintPageProps) {
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'ready'; html: string }
    | { status: 'forbidden'; message: string }
    | { status: 'error'; message: string }
  >({ status: 'loading' });

  const loadBlueprint = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const payload = await fetcher();
      if (!payload || typeof payload.html !== 'string' || !payload.html.trim()) {
        setState({ status: 'error', message: '系统蓝图返回内容无效，请稍后重试' });
        return;
      }
      setState({ status: 'ready', html: payload.html });
    } catch (err) {
      if (err instanceof QmsClientApiError && (err.status === 401 || err.status === 403)) {
        setState({ status: 'forbidden', message: err.message });
        return;
      }
      setState({
        status: 'error',
        message: err instanceof Error && err.message ? err.message : '系统蓝图加载失败，请稍后重试',
      });
    }
  }, [fetcher]);

  useEffect(() => {
    void loadBlueprint();
  }, [loadBlueprint]);

  const handleBack = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }
    if (typeof window !== 'undefined') {
      try {
        window.history.pushState(window.history.state, '', QMS_ROUTES.dashboard);
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      } catch {
        // Ignore history restrictions in non-standard browsing contexts.
      }
    }
  }, [onBack]);

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="系统蓝图"
        description="质量工作台总体架构、模块边界与演进蓝图（登录只读）"
        actions={
          <Button variant="outline" onClick={handleBack}>
            返回质量总览
          </Button>
        }
      />
      <WorkbenchDataCard title="质量工作台系统蓝图">
        {state.status === 'loading' ? (
          <WorkbenchLoading message="正在加载系统蓝图…" />
        ) : state.status === 'forbidden' ? (
          <WorkbenchForbidden message={state.message} />
        ) : state.status === 'error' ? (
          <WorkbenchError
            message={state.message}
            retryLabel="重新加载"
            onRetry={() => {
              void loadBlueprint();
            }}
          />
        ) : (
          <iframe
            className="qms-blueprint-frame"
            title="质量工作台系统蓝图"
            sandbox={QMS_BLUEPRINT_IFRAME_SANDBOX}
            referrerPolicy="no-referrer"
            srcDoc={state.html}
          />
        )}
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default SystemBlueprintPage;
