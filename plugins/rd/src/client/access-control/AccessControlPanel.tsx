import { TabList } from '../ui/TabList';
import React, { useId, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { AccessProfileMeResponse } from '../../shared/access-control/index';
import { AccessAuditLogsView } from './AccessAuditLogsView';
import {
  AccessControlProvider,
  useHasAccessControlProvider,
  useWorkbenchCapabilities,
} from './AccessControlContext';
import { useAccessControlAuth } from './accessControlApi';
import {
  AC_TOKENS,
  bannerStyle,
  panelRootStyle,
  pillStyle,
  segmentBtnStyle,
  segmentedBarStyle,
} from './accessControlStyles';
import { MembersRolesView } from './MembersRolesView';
import { RoleMatrixView } from './RoleMatrixView';
import { TrialAllowlistView } from './TrialAllowlistView';

export type AccessControlTabKey = 'members' | 'allowlist' | 'matrix' | 'audit';

export interface AccessControlPanelProps {
  apiClient?: APIClientLike | null;
  initialTab?: AccessControlTabKey;
  initialProfile?: AccessProfileMeResponse | null;
}

export const ACCESS_CONTROL_TABS: ReadonlyArray<{ key: AccessControlTabKey; label: string }> = [
  { key: 'members', label: '成员角色' },
  { key: 'allowlist', label: '试用白名单' },
  { key: 'matrix', label: '权限矩阵' },
  { key: 'audit', label: '操作审计' },
];

const AccessControlPanelInner: React.FC<{
  apiClient?: APIClientLike | null;
  initialTab: AccessControlTabKey;
}> = ({ apiClient, initialTab }) => {
  useAccessControlAuth(apiClient);
  const { loading, userId, primaryRoleLabel, isAdmin, capabilities, error } =
    useWorkbenchCapabilities();

  const tabsId = useId();
  const [activeTab, setActiveTab] = useState<AccessControlTabKey>(initialTab);
  const [auditRefreshSignal, setAuditRefreshSignal] = useState(0);

  const handleMutated = () => {
    setAuditRefreshSignal((n) => n + 1);
  };

  return (
    <section style={panelRootStyle} data-testid="access-control-panel">
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '12px',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: AC_TOKENS.textPrimary }}>
            权限与成员治理台
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: AC_TOKENS.textSecondary }}>
            复用 NocoBase 原生账号与角色底座，统一治理标准 6 角色、飞书动态试用白名单与不可变权限审计。
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={pillStyle(isAdmin ? 'primary' : 'neutral')} data-testid="current-role-badge">
            {loading ? '正在核验角色...' : `当前角色：${primaryRoleLabel}`}
          </span>
          {!loading && !capabilities.canManageAccess && (
            <span style={pillStyle('warning')}>只读保护态</span>
          )}
        </div>
      </header>

      {error && (
        <div style={bannerStyle('warning')}>
          角色能力核验未就绪，系统已按 fail-closed 策略收敛为只读态：{error}
        </div>
      )}

      <nav aria-label="权限治理子页签" style={{ display: 'flex' }}>
        <TabList aria-label="权限治理视图" style={segmentedBarStyle}>
          {ACCESS_CONTROL_TABS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                id={`${tabsId}-${tab.key}`}
                aria-controls={`${tabsId}-panel`}
                data-testid={`access-tab-${tab.key}`}
                style={segmentBtnStyle(active)}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </TabList>
      </nav>

      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${activeTab}`}>
        {activeTab === 'members' && (
          <MembersRolesView
            currentUserId={userId}
            canManageAccess={capabilities.canManageAccess}
            onMutated={handleMutated}
          />
        )}
        {activeTab === 'allowlist' && (
          <TrialAllowlistView
            canManageAccess={capabilities.canManageAccess}
            onMutated={handleMutated}
          />
        )}
        {activeTab === 'matrix' && <RoleMatrixView />}
        {activeTab === 'audit' && (
          <AccessAuditLogsView
            canManageAccess={capabilities.canManageAccess}
            refreshSignal={auditRefreshSignal}
          />
        )}
      </div>
    </section>
  );
};

export const AccessControlPanel: React.FC<AccessControlPanelProps> = ({
  apiClient,
  initialTab = 'members',
  initialProfile,
}) => {
  const hasProvider = useHasAccessControlProvider();
  if (hasProvider && !initialProfile) {
    return <AccessControlPanelInner apiClient={apiClient} initialTab={initialTab} />;
  }
  return (
    <AccessControlProvider apiClient={apiClient} initialProfile={initialProfile ?? null}>
      <AccessControlPanelInner apiClient={apiClient} initialTab={initialTab} />
    </AccessControlProvider>
  );
};
