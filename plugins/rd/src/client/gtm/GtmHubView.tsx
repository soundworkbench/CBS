import { Button, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  ArrowLeft,
  Layers,
  Lock,
  RefreshCw,
  X,
} from 'lucide-react';
import { GTM_WRITE_ROLES, type GtmSubTab, type GtmSummaryResponse } from '../../shared/gtm/index';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import growthHubCss from './growth-hub.css?raw';
import { useGtmApi, type GtmApiClient } from './gtmApi';
import { gtmStyles as styles, gtmGrid } from './gtmStyles';
import { GrowthPerformancePanel } from './GrowthPerformancePanel';
import { GrowthProfitabilityPanel } from './GrowthProfitabilityPanel';
import { GtmFirstOrdersPanel } from './GtmFirstOrdersPanel';
import { GtmLaunchPanel } from './GtmLaunchPanel';
import { GtmSalesKitPanel } from './GtmSalesKitPanel';
import { GtmValuePropPanel } from './GtmValuePropPanel';

export const GROWTH_HUB_TABS = [
  'performance',
  'profitability',
  'launch',
  'first-orders',
] as const;
export type GrowthPrimaryTab = (typeof GROWTH_HUB_TABS)[number];

export const LAUNCH_SUB_TABS = [
  'launch',
  'value-prop',
  'sales-kit',
] as const;
export type LaunchSubTab = (typeof LAUNCH_SUB_TABS)[number];

export type GrowthHubTab = GrowthPrimaryTab | LaunchSubTab;

const ALL_GROWTH_VIEWS: readonly GrowthHubTab[] = [
  'performance',
  'profitability',
  'launch',
  'value-prop',
  'sales-kit',
  'first-orders',
];

export const GROWTH_HUB_TAB_LABELS: Record<GrowthPrimaryTab, string> = {
  performance: '产品表现',
  profitability: '盈利分析',
  launch: '上市计划',
  'first-orders': '样板与复盘',
};

export const LAUNCH_SUB_TAB_LABELS: Record<LaunchSubTab, string> = {
  launch: '上市排期',
  'value-prop': '卖点与竞争',
  'sales-kit': '销售工具包',
};

const LEGACY_TO_GROWTH_TAB: Record<GtmSubTab, GrowthHubTab> = {
  'gtm-launch': 'launch',
  'gtm-value-prop': 'value-prop',
  'gtm-sales-kit': 'sales-kit',
  'gtm-first-orders': 'first-orders',
};

const GROWTH_TO_LEGACY_TAB: Partial<Record<GrowthHubTab, GtmSubTab>> = {
  launch: 'gtm-launch',
  'value-prop': 'gtm-value-prop',
  'sales-kit': 'gtm-sales-kit',
  'first-orders': 'gtm-first-orders',
};

function normalizeGrowthTab(tab?: GtmSubTab | GrowthHubTab): GrowthHubTab | undefined {
  if (!tab) return undefined;
  if ((ALL_GROWTH_VIEWS as readonly string[]).includes(tab)) {
    return tab as GrowthHubTab;
  }
  return LEGACY_TO_GROWTH_TAB[tab as GtmSubTab];
}

function toPrimaryTab(tab: GrowthHubTab): GrowthPrimaryTab {
  return tab === 'value-prop' || tab === 'sales-kit' ? 'launch' : tab;
}

const GROWTH_STYLE_ID = 'swb-rd-growth-hub-styles';

function ensureGrowthHubStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(GROWTH_STYLE_ID);
  if (existing) {
    if (existing.textContent !== growthHubCss) existing.textContent = growthHubCss;
    return;
  }
  const style = document.createElement('style');
  style.id = GROWTH_STYLE_ID;
  style.textContent = growthHubCss;
  document.head.appendChild(style);
}

export interface GtmHubViewProps {
  canWrite?: boolean;
  actorRoles?: readonly string[];
  onToggleMobileNav?: () => void;
  activeSubTab?: GtmSubTab | GrowthHubTab;
  navigationInSidebar?: boolean;
  defaultSubTab?: GtmSubTab | GrowthHubTab;
  onSubTabChange?: (tab: GtmSubTab) => void;
  onGrowthTabChange?: (tab: GrowthHubTab) => void;
  apiClient?: APIClientLike | null;
  api?: GtmApiClient;
  productId?: string | number | null;
  productName?: string | null;
  returnPath?: string | null;
  initialTab?: GtmSubTab | GrowthHubTab;
  canViewBusinessFinancials?: boolean;
  onBack?: () => void;
  onNavigatePath?: (path: string) => void;
}

const GROWTH_TAB_META: ReadonlyArray<{
  key: GrowthPrimaryTab;
  subtitle: string;
}> = [
  {
    key: 'performance',
    subtitle: '上市 90 天实绩表现 × 专业设备导流协同（非叠加） × 指标偏差闭环',
  },
  {
    key: 'profitability',
    subtitle: '实绩基线只读对账 × 物理隔离商业测算沙盘（不污染实绩库）',
  },
  {
    key: 'launch',
    subtitle: '营销二级计划 × 卖点与竞争 × 六五六销售工具包',
  },
  {
    key: 'first-orders',
    subtitle: 'PLMM 老客户新产品漏斗 × 满三单收归货架 × 上市后商业复盘',
  },
];

export const GtmHubView: React.FC<GtmHubViewProps> = ({
  canWrite: explicitCanWrite,
  actorRoles,
  onToggleMobileNav,
  activeSubTab,
  navigationInSidebar = false,
  defaultSubTab,
  onSubTabChange,
  onGrowthTabChange,
  apiClient,
  api: explicitApi,
  productId,
  productName,
  returnPath,
  initialTab,
  canViewBusinessFinancials = false,
  onBack,
  onNavigatePath,
}) => {
  const canWrite =
    explicitCanWrite !== undefined
      ? explicitCanWrite
      : actorRoles !== undefined
        ? GTM_WRITE_ROLES.some((role) => actorRoles.includes(role))
        : true;
  const hookApi = useGtmApi(apiClient);
  const api = explicitApi ?? hookApi;
  const swrScopeKey = useSwrScopeKey();

  const controlledTab = normalizeGrowthTab(activeSubTab);
  const resolvedDefaultTab =
    controlledTab ?? normalizeGrowthTab(initialTab) ?? normalizeGrowthTab(defaultSubTab) ?? 'performance';

  const [internalTab, setInternalTab] = useState<GrowthHubTab>(resolvedDefaultTab);
  const currentTab: GrowthHubTab = controlledTab ?? internalTab;
  const activePrimaryTab: GrowthPrimaryTab = toPrimaryTab(currentTab);

  const [scopeCleared, setScopeCleared] = useState(false);
  const cachedSummary = !explicitApi
    ? getCached<GtmSummaryResponse>(swrScopeKey, 'gtm:summary')
    : undefined;
  const [summary, setSummary] = useState<GtmSummaryResponse | null>(() => cachedSummary ?? null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  useEffect(() => {
    ensureGrowthHubStyles();
  }, []);

  useEffect(() => {
    if (controlledTab) {
      setInternalTab(controlledTab);
    }
  }, [controlledTab]);

  useEffect(() => {
    setScopeCleared(false);
  }, [productId]);

  const activeProductId =
    !scopeCleared && productId !== undefined && productId !== null && String(productId).trim() !== ''
      ? productId
      : null;
  const activeProductName = activeProductId !== null ? productName ?? null : null;

  const loadSummary = useCallback(async (forceRefresh = false) => {
    if (navigationInSidebar) return;
    if (forceRefresh) setSummaryLoading(true);
    try {
      const data = explicitApi
        ? await explicitApi.getSummary(forceRefresh ? { refresh: '1' } : undefined)
        : await swrFetch(
            swrScopeKey,
            'gtm:summary',
            ({ forceRefresh: force }) => api.getSummary(force ? { refresh: '1' } : undefined),
            { forceRefresh },
          );
      setSummary(data);
    } catch {
      // Sub-panels surface detailed API errors directly
    } finally {
      setSummaryLoading(false);
    }
  }, [api, explicitApi, navigationInSidebar, swrScopeKey]);

  const handleDataChanged = useCallback(() => {
    invalidateSwr('gtm:');
    void loadSummary(true);
  }, [loadSummary]);

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  const handleSelectTab = (tab: GrowthHubTab) => {
    if (controlledTab === undefined) {
      setInternalTab(tab);
    }
    if (onGrowthTabChange) {
      onGrowthTabChange(tab);
      return;
    }
    const legacy = GROWTH_TO_LEGACY_TAB[tab];
    if (legacy) {
      onSubTabChange?.(legacy);
    }
  };

  const handleBackToProduct = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (returnPath && onNavigatePath) {
      onNavigatePath(returnPath);
    }
  };

  const legacyTabAttr = GROWTH_TO_LEGACY_TAB[currentTab] ?? currentTab;

  return (
    <div
      className="sw-growth-root"
      style={styles.root}
      data-gtm-hub-root="true"
      data-gtm-active-subtab={legacyTabAttr}
      data-growth-active-tab={currentTab}
    >
      <WorkbenchPageHeader
        title="上市增长"
        actions={
          <>
            {onToggleMobileNav && (
              <button
                type="button"
                className="ops-icon-btn ops-mobile-toggle"
                aria-label="展开导航菜单"
                onClick={onToggleMobileNav}
              >
                ☰
              </button>
            )}
            {!navigationInSidebar && (
              <Button
                variant="outline"
                size="sm"
                disabled={summaryLoading}
                aria-busy={summaryLoading}
                onClick={() => void loadSummary(true)}
              >
                <RefreshCw style={styles.icon} />
                刷新
              </Button>
            )}
          </>
        }
      />

      {!navigationInSidebar && (
        <TabList
          className="sw-tabs"
          data-variant="pill"
          aria-label="增长视图"
          data-growth-tabs="true"
        >
          {GROWTH_TAB_META.map(({ key }) => {
            const active = activePrimaryTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                data-growth-tab-btn={key}
                data-gtm-subtab-btn={GROWTH_TO_LEGACY_TAB[key] ?? key}
                onClick={() => handleSelectTab(key)}
              >
                {GROWTH_HUB_TAB_LABELS[key]}
              </button>
            );
          })}
        </TabList>
      )}

      {activeProductId !== null && (
        <div className="sw-growth-scope-bar" data-growth-scope-bar="true">
          <div className="sw-growth-actions">
            <span className="sw-growth-scope-chip" data-growth-scope-chip="true">
              <Layers size={13} />
              当前产品范围：{activeProductName || `#${activeProductId}`}
            </span>
          </div>
          <div className="sw-growth-actions">
            {(onBack || (returnPath && onNavigatePath)) && (
              <Button
                variant="outline"
                size="sm"
                data-growth-return-btn="true"
                onClick={handleBackToProduct}
              >
                <ArrowLeft size={13} />← 返回产品详情
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              data-growth-clear-scope-btn="true"
              onClick={() => setScopeCleared(true)}
            >
              <X size={13} />切换至全组合
            </Button>
          </div>
        </div>
      )}

      {!navigationInSidebar && (
        <div style={styles.card}>
          <div style={{ ...gtmGrid(150), marginTop: 4 }}>
            <div style={styles.metric}>
              <div style={styles.small}>上市计划与 GA 就绪度</div>
              <div style={styles.metricRow}>
                <span style={styles.number}>
                  {summary?.launch_plans ? `${summary.launch_plans.avg_readiness_score}%` : '--'}
                </span>
                <span style={styles.small}>
                  {summary?.launch_plans ? `${summary.launch_plans.total} 个计划` : ''}
                </span>
              </div>
            </div>

            <div style={styles.metric}>
              <div style={styles.small}>已核验卖点与竞品攻防</div>
              <div style={styles.metricRow}>
                <span style={styles.number}>
                  {summary?.value_propositions ? summary.value_propositions.verified : '--'}
                </span>
                <span style={styles.small}>
                  {summary?.value_propositions ? `/ 共 ${summary.value_propositions.total} 条` : ''}
                </span>
              </div>
            </div>

            <div style={styles.metric}>
              <div style={styles.smallSplit}>
                <span>已发布六五六工具包</span>
                <Lock style={styles.dangerIcon} />
              </div>
              <div style={styles.metricRow}>
                <span style={styles.number}>
                  {summary?.sales_kits ? summary.sales_kits.published : '--'}
                </span>
                <span style={styles.dangerText}>
                  {summary?.sales_kits ? `内部 FAQ 锁 ${summary.sales_kits.internal_faq_locked_count}` : ''}
                </span>
              </div>
            </div>

            <div style={styles.metric}>
              <div style={styles.small}>前三单样板点达成</div>
              <div style={styles.metricRow}>
                <span style={styles.number}>
                  {summary?.first_orders ? summary.first_orders.lighthouse_won : '--'}
                </span>
                <span style={styles.successText}>
                  {summary?.first_orders && summary.first_orders.shelf_promotion_ready_groups.length > 0
                    ? `${summary.first_orders.shelf_promotion_ready_groups.length} 组建议收归货架`
                    : summary?.first_orders
                      ? `老客占比 ${summary.first_orders.existing_customer_ratio_pct}%`
                      : ''}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {currentTab === 'performance' && (
        <GrowthPerformancePanel
          api={api}
          canWrite={canWrite}
          canViewBusinessFinancials={canViewBusinessFinancials}
          productId={activeProductId}
          productName={activeProductName}
          onNavigatePath={onNavigatePath}
          onDataChanged={handleDataChanged}
        />
      )}
      {currentTab === 'profitability' && (
        <GrowthProfitabilityPanel
          api={api}
          canWrite={canWrite}
          canViewBusinessFinancials={canViewBusinessFinancials}
          productId={activeProductId}
          productName={activeProductName}
          onDataChanged={handleDataChanged}
        />
      )}
      {!navigationInSidebar && activePrimaryTab === 'launch' && (
        <div
          className="sw-growth-sub-switcher"
          role="group"
          aria-label="上市计划子视图"
          data-growth-launch-subtabs="true"
        >
          {LAUNCH_SUB_TABS.map((subKey) => {
            const active = currentTab === subKey;
            return (
              <button
                key={subKey}
                type="button"
                className="sw-growth-sub-btn"
                aria-pressed={active}
                data-growth-sub-btn={subKey}
                data-gtm-subtab-btn={GROWTH_TO_LEGACY_TAB[subKey] ?? subKey}
                onClick={() => handleSelectTab(subKey)}
              >
                {LAUNCH_SUB_TAB_LABELS[subKey]}
              </button>
            );
          })}
        </div>
      )}

      {currentTab === 'launch' && (
        <GtmLaunchPanel
          api={api}
          canWrite={canWrite}
          productId={activeProductId}
          onDataChanged={handleDataChanged}
        />
      )}
      {currentTab === 'value-prop' && (
        <GtmValuePropPanel
          api={api}
          canWrite={canWrite}
          productId={activeProductId}
          onDataChanged={handleDataChanged}
        />
      )}
      {currentTab === 'sales-kit' && (
        <GtmSalesKitPanel
          api={api}
          canWrite={canWrite}
          productId={activeProductId}
          onDataChanged={handleDataChanged}
        />
      )}
      {currentTab === 'first-orders' && (
        <GtmFirstOrdersPanel
          api={api}
          canWrite={canWrite}
          canViewBusinessFinancials={canViewBusinessFinancials}
          productId={activeProductId}
          onNavigatePath={onNavigatePath}
          onDataChanged={handleDataChanged}
        />
      )}
    </div>
  );
};
