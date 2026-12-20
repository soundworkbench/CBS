import React, { useCallback, useEffect } from 'react';
import {
  Button,
  WorkbenchDataCard,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { QMS_ROUTES } from '../../shared/shell-domain';

export const QMS_SHARED_BLUEPRINT_PATH = '/blueprint/qms' as const;

export interface SystemBlueprintPageProps {
  readonly onBack?: () => void;
  readonly onRedirect?: (targetPath: string) => void;
  readonly targetPath?: string;
}

function navigateSpa(path: string, replace = false): void {
  if (typeof window === 'undefined') return;
  try {
    if (replace && typeof window.history.replaceState === 'function') {
      window.history.replaceState(window.history.state, '', path);
    } else {
      window.history.pushState(window.history.state, '', path);
    }
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  } catch {
    try {
      window.location.replace(path);
    } catch {
      // Ignore navigation restrictions in non-standard browsing contexts.
    }
  }
}

export function SystemBlueprintPage({
  onBack,
  onRedirect,
  targetPath = QMS_SHARED_BLUEPRINT_PATH,
}: SystemBlueprintPageProps) {
  const handleRedirect = useCallback(() => {
    if (onRedirect) {
      onRedirect(targetPath);
      return;
    }
    navigateSpa(targetPath, true);
  }, [onRedirect, targetPath]);

  useEffect(() => {
    handleRedirect();
  }, [handleRedirect]);

  const handleBack = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }
    navigateSpa(QMS_ROUTES.dashboard, false);
  }, [onBack]);

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="系统蓝图"
        description="质量工作台系统蓝图已统一迁入全司共享系统蓝图中心"
        actions={
          <Button variant="outline" onClick={handleBack}>
            返回质量总览
          </Button>
        }
      />
      <WorkbenchDataCard title="正在前往共享系统蓝图">
        <div className="qms-blueprint-redirect" data-testid="qms-blueprint-redirect">
          <p className="qms-muted-text">
            正在为您平滑跳转至共享系统蓝图（<span className="qms-code-mono">{targetPath}</span>）。如果页面未能自动跳转，请点击下方按钮手动前往。
          </p>
          <div className="qms-inline-row">
            <Button type="button" onClick={handleRedirect}>
              前往共享系统蓝图
            </Button>
            <Button type="button" variant="outline" onClick={handleBack}>
              返回质量总览
            </Button>
          </div>
        </div>
      </WorkbenchDataCard>
    </WorkbenchPage>
  );
}

export default SystemBlueprintPage;
