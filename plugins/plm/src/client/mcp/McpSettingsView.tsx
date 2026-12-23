import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Alert, Button, WorkbenchPage, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';

export interface McpSettingsViewProps {
  apiClient?: APIClientLike | null;
  onToggleMobileNav?: () => void;
  onToast?: (message: string) => void;
}

export function McpSettingsView({ onToggleMobileNav }: McpSettingsViewProps) {
  return (
    <WorkbenchPage data-testid="rd-mcp-settings-view" data-mcp-settings-view="true">
      <WorkbenchPageHeader
        title="MCP 接入"
        description="个人 MCP 接入与密钥管理已移至全司统一入口。请点击顶部共享外壳的「MCP 接入」按钮，管理统一密钥并查看 /mcp 接入地址。"
        actions={onToggleMobileNav && (
          <Button variant="outline" onClick={onToggleMobileNav}>展开导航菜单</Button>
        )}
      />
      <Alert>旧密钥已自动迁移，原有接入方式仍可使用，无需换钥。</Alert>
    </WorkbenchPage>
  );
}
