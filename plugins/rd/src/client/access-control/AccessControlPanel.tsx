import { WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import React, { useEffect, useId, useRef, useState } from 'react';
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
  bannerStyle,
  panelRootStyle,
  pillStyle,
  segmentBtnStyle,
  segmentedBarStyle,
} from './accessControlStyles';
import { MembersRolesView } from './MembersRolesView';
import { RoleMatrixView } from './RoleMatrixView';
import { TrialAllowlistView } from './TrialAllowlistView';
import { VaultSecurityGovernancePanel } from './VaultSecurityGovernancePanel';

export type AccessControlTabKey = 'members' | 'allowlist' | 'matrix' | 'audit' | 'security';

const securityTab = { key: 'security', label: '安全防泄密' } as const;

export interface AccessControlPanelProps {
  apiClient?: APIClientLike | null;
  initialTab?: AccessControlTabKey;
  section?: 'access' | 'audit';
  onToggleMobileNav?: () => void;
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
  section?: AccessControlPanelProps['section'];
  onToggleMobileNav?: () => void;
}> = ({ apiClient, initialTab, section, onToggleMobileNav }) => {
  useAccessControlAuth(apiClient);
  const { loading, userId, roles, primaryRoleLabel, isAdmin, accessAdminEnabled, capabilities, error } =
    useWorkbenchCapabilities();

  const canViewSecurity = Boolean(userId) && roles.some(role =>
    ['rd_builder', 'doc_control', 'plm_admin'].includes(role.trim().toLowerCase()));
  const tabsId = useId();
  const [selectedTab, setActiveTab] = useState<AccessControlTabKey>(() => {
    if (initialTab === 'security') return 'security';
    if (accessAdminEnabled === false) return 'matrix';
    return section ? 'members' : initialTab;
  });
  const activeTab = selectedTab === 'security' && !canViewSecurity ? 'matrix' : selectedTab;
  const userSelectedTabRef = useRef(false);
  const [auditRefreshSignal, setAuditRefreshSignal] = useState(0);

  useEffect(() => {
    if (accessAdminEnabled === false && !userSelectedTabRef.current) {
      setActiveTab('matrix');
    }
  }, [accessAdminEnabled]);

  const handleMutated = () => {
    setAuditRefreshSignal((n) => n + 1);
  };

  const renderAdminDisabledNotice = (label: string) => (
    <div style={bannerStyle('info')} role="status" data-testid="access-admin-disabled-notice">
      当前环境未开启权限管理后台开关（只读展示态），{label}接口暂未启用；可切换至「权限矩阵」查看角色读写边界。
    </div>
  );

  if (section === 'audit') {
    if (accessAdminEnabled === null) {
      return <div style={bannerStyle('info')} role="status">正在核验权限管理开关…</div>;
    }
    if (accessAdminEnabled === false) {
      return renderAdminDisabledNotice('操作审计');
    }
    return <AccessAuditLogsView canManageAccess={capabilities.canManageAccess} />;
  }

  const tabs = ACCESS_CONTROL_TABS.filter(tab => !section || tab.key !== 'audit');
  if (section && canViewSecurity) tabs.push(securityTab);
  const standaloneAudit = !section && canViewSecurity && (activeTab === 'audit' || activeTab === 'security');
  const topTab = standaloneAudit ? 'audit' : activeTab;
  const selectTab = (key: AccessControlTabKey) => {
    userSelectedTabRef.current = true;
    setActiveTab(key);
  };
  return (
    <section style={section ? { display: 'grid', gap: 16, minWidth: 0 } : panelRootStyle} className={section ? 'grid gap-4' : undefined} data-testid="access-control-panel">
      {!section && <WorkbenchPageHeader title="权限与成员治理台"
        description="管理成员角色、试用白名单和权限审计记录。"
        actions={<>
          {onToggleMobileNav && <button type="button" className="ops-icon-btn ops-mobile-toggle"
            aria-label="展开导航菜单" onClick={onToggleMobileNav}>☰</button>}
          <span style={pillStyle(isAdmin ? 'primary' : 'neutral')} data-testid="current-role-badge">
            {loading ? '正在核验角色...' : `当前角色：${primaryRoleLabel}`}
          </span>
          {!loading && !capabilities.canManageAccess && (
            <span style={pillStyle('warning')}>只读保护态</span>
          )}
        </>}
      />}

      {error && (
        <div style={bannerStyle('warning')}>
          角色能力核验未就绪，系统已按 fail-closed 策略收敛为只读态：{error}
        </div>
      )}

      <nav aria-label="权限治理子页签" style={{ display: 'flex', alignItems: 'center' }}>
        <TabList aria-label="权限治理视图" style={segmentedBarStyle}>
          {tabs.map((tab) => {
            const active = topTab === tab.key;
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
                onClick={() => selectTab(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </TabList>
      </nav>

      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${topTab}`}>
        {standaloneAudit && (
          <TabList aria-label="审计范围" style={{ ...segmentedBarStyle, marginBottom: 12 }}>
            {([{ key: 'audit', label: '操作记录' }, securityTab] as const).map(tab => (
              <button key={tab.key} type="button" role="tab" aria-selected={activeTab === tab.key}
                style={segmentBtnStyle(activeTab === tab.key)} onClick={() => selectTab(tab.key)}>
                {tab.label}
              </button>
            ))}
          </TabList>
        )}
        {activeTab === 'security' && canViewSecurity && <VaultSecurityGovernancePanel key={userId} />}
        {activeTab === 'members' && (
          accessAdminEnabled === null ? (
            <div style={bannerStyle('info')} role="status">正在核验权限管理开关…</div>
          ) : accessAdminEnabled === false ? (
            renderAdminDisabledNotice('成员角色管理')
          ) : (
            <MembersRolesView
              currentUserId={userId}
              canManageAccess={capabilities.canManageAccess}
              onMutated={handleMutated}
            />
          )
        )}
        {activeTab === 'allowlist' && (
          accessAdminEnabled === null ? (
            <div style={bannerStyle('info')} role="status">正在核验权限管理开关…</div>
          ) : accessAdminEnabled === false ? (
            renderAdminDisabledNotice('试用白名单管理')
          ) : (
            <TrialAllowlistView
              canManageAccess={capabilities.canManageAccess}
              onMutated={handleMutated}
            />
          )
        )}
        {activeTab === 'matrix' && <RoleMatrixView />}
        {activeTab === 'audit' && (
          accessAdminEnabled === null ? (
            <div style={bannerStyle('info')} role="status">正在核验权限管理开关…</div>
          ) : accessAdminEnabled === false ? (
            renderAdminDisabledNotice('操作审计')
          ) : (
            <AccessAuditLogsView
              canManageAccess={capabilities.canManageAccess}
              refreshSignal={auditRefreshSignal}
            />
          )
        )}
      </div>
    </section>
  );
};

export const AccessControlPanel: React.FC<AccessControlPanelProps> = ({
  apiClient,
  initialTab = 'members',
  initialProfile, onToggleMobileNav, section,
}) => {
  const hasProvider = useHasAccessControlProvider();
  if (hasProvider && !initialProfile) {
    return <AccessControlPanelInner apiClient={apiClient} initialTab={initialTab} section={section} onToggleMobileNav={onToggleMobileNav} />;
  }
  return (
    <AccessControlProvider apiClient={apiClient} initialProfile={initialProfile ?? null}>
      <AccessControlPanelInner apiClient={apiClient} initialTab={initialTab} section={section} onToggleMobileNav={onToggleMobileNav} />
    </AccessControlProvider>
  );
};
