import { Button, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Layers,
  Lock,
  PieChart,
  RefreshCw,
  Rocket,
  Swords,
  Target,
  X,
} from 'lucide-react';
import type { GtmSubTab, GtmSummaryResponse } from '../../shared/gtm/index';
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
  'value-prop',
  'sales-kit',
  'first-orders',
] as const;
export type GrowthHubTab = (typeof GROWTH_HUB_TABS)[number];

export const GROWTH_HUB_TAB_LABELS: Record<GrowthHubTab, string> = {
  performance: '产品表现',
  profitability: '盈利分析',
  launch: '上市计划',
  'value-prop': '卖点与竞争',
  'sales-kit': '销售工具包',
  'first-orders': '样板与复盘',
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
  if ((GROWTH_HUB_TABS as readonly string[]).includes(tab)) {
    return tab as GrowthHubTab;
  }
  return LEGACY_TO_GROWTH_TAB[tab as GtmSubTab];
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
  initialTab?: GrowthHubTab;
  canViewBusinessFinancials?: boolean;
  onBack?: () => void;
  onNavigatePath?: (path: string) => void;
}

const GROWTH_TAB_META: ReadonlyArray<{
  key: GrowthHubTab;
  subtitle: string;
  Icon: typeof Rocket;
}> = [
  {
    key: 'performance',
    subtitle: '上市 90 天实绩表现 × 专业设备导流协同（非叠加） × 指标偏差闭环',
    Icon: BarChart3,
  },
  {
    key: 'profitability',
    subtitle: '实绩基线只读对账 × 物理隔离商业测算沙盘（不污染实绩库）',
    Icon: PieChart,
  },
  {
    key: 'launch',
    subtitle: '营销二级计划 × 6 域就绪矩阵 × IPD 里程碑对齐',
    Icon: Rocket,
  },
  {
    key: 'value-prop',
    subtitle: '$APPEALS 8 维对比 × FFAB 卖点卡 × 竞品攻防卡',
    Icon: Swords,
  },
  {
    key: 'sales-kit',
    subtitle: '六五六资料矩阵 × 一纸禅字数核验 × 内部 FAQ 红线锁',
    Icon: BookOpen,
  },
  {
    key: 'first-orders',
    subtitle: 'PLMM 老客户新产品漏斗 × 满三单收归货架 × 上市后商业复盘',
    Icon: Target,
  },
];

export const GtmHubView: React.FC<GtmHubViewProps> = ({
  canWrite = true,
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
  const hookApi = useGtmApi(apiClient);
  const api = explicitApi ?? hookApi;

  const controlledTab = normalizeGrowthTab(activeSubTab);
  const resolvedDefaultTab =
    controlledTab ?? initialTab ?? normalizeGrowthTab(defaultSubTab) ?? 'performance';

  const [internalTab, setInternalTab] = useState<GrowthHubTab>(resolvedDefaultTab);
  const currentTab: GrowthHubTab = controlledTab ?? internalTab;

  const [scopeCleared, setScopeCleared] = useState(false);
  const [summary, setSummary] = useState<GtmSummaryResponse | null>(null);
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

  const loadSummary = useCallback(async () => {
    if (navigationInSidebar) return;
    setSummaryLoading(true);
    try {
      const data = await api.getSummary();
      setSummary(data);
    } catch {
      // Sub-panels surface detailed API errors directly
    } finally {
      setSummaryLoading(false);
    }
  }, [api, navigationInSidebar]);

  useEffect(() => {
    void loadSummary();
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

  const activeMeta = GROWTH_TAB_META.find((t) => t.key === currentTab) ?? GROWTH_TAB_META[0]!;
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
        title={
          navigationInSidebar
            ? `经营 · 增长 · ${GROWTH_HUB_TAB_LABELS[currentTab]}`
            : '经营 · 增长（GTM 商业化与上市协同中心）'
        }
        description={navigationInSidebar ? undefined : activeMeta.subtitle}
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
                disabled={summaryLoading}
                aria-busy={summaryLoading}
                onClick={() => void loadSummary()}
              >
                <RefreshCw style={styles.icon} />
                刷新总览
              </Button>
            )}
          </>
        }
      />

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
                  {summary ? `${summary.launch_plans.avg_readiness_score}%` : '--'}
                </span>
                <span style={styles.small}>
                  {summary ? `${summary.launch_plans.total} 个计划` : ''}
                </span>
              </div>
            </div>

            <div style={styles.metric}>
              <div style={styles.small}>已核验卖点与竞品攻防</div>
              <div style={styles.metricRow}>
                <span style={styles.number}>
                  {summary ? summary.value_propositions.verified : '--'}
                </span>
                <span style={styles.small}>
                  {summary ? `/ 共 ${summary.value_propositions.total} 条` : ''}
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
                  {summary ? summary.sales_kits.published : '--'}
                </span>
                <span style={styles.dangerText}>
                  {summary ? `内部 FAQ 锁 ${summary.sales_kits.internal_faq_locked_count}` : ''}
                </span>
              </div>
            </div>

            <div style={styles.metric}>
              <div style={styles.small}>前三单样板点达成</div>
              <div style={styles.metricRow}>
                <span style={styles.number}>
                  {summary ? summary.first_orders.lighthouse_won : '--'}
                </span>
                <span style={styles.successText}>
                  {summary && summary.first_orders.shelf_promotion_ready_groups.length > 0
                    ? `${summary.first_orders.shelf_promotion_ready_groups.length} 组建议收归货架`
                    : summary
                      ? `老客占比 ${summary.first_orders.existing_customer_ratio_pct}%`
                      : ''}
                </span>
              </div>
            </div>
          </div>

          <TabList className="sw-growth-tab-bar" aria-label="经营增长与 GTM 子板块">
            {GROWTH_TAB_META.map(({ key, Icon }) => {
              const active = currentTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-growth-tab-btn={key}
                  data-gtm-subtab-btn={GROWTH_TO_LEGACY_TAB[key] ?? key}
                  onClick={() => handleSelectTab(key)}
                  className="sw-growth-tab-btn"
                >
                  <Icon style={styles.icon} />
                  <span>{GROWTH_HUB_TAB_LABELS[key]}</span>
                </button>
              );
            })}
          </TabList>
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
          onDataChanged={() => void loadSummary()}
        />
      )}
      {currentTab === 'profitability' && (
        <GrowthProfitabilityPanel
          api={api}
          canWrite={canWrite}
          canViewBusinessFinancials={canViewBusinessFinancials}
          productId={activeProductId}
          productName={activeProductName}
          onDataChanged={() => void loadSummary()}
        />
      )}
      {currentTab === 'launch' && (
        <GtmLaunchPanel
          api={api}
          canWrite={canWrite}
          productId={activeProductId}
          onDataChanged={() => void loadSummary()}
        />
      )}
      {currentTab === 'value-prop' && (
        <GtmValuePropPanel
          api={api}
          canWrite={canWrite}
          productId={activeProductId}
          onDataChanged={() => void loadSummary()}
        />
      )}
      {currentTab === 'sales-kit' && (
        <GtmSalesKitPanel
          api={api}
          canWrite={canWrite}
          productId={activeProductId}
          onDataChanged={() => void loadSummary()}
        />
      )}
      {currentTab === 'first-orders' && (
        <GtmFirstOrdersPanel
          api={api}
          canWrite={canWrite}
          canViewBusinessFinancials={canViewBusinessFinancials}
          productId={activeProductId}
          onNavigatePath={onNavigatePath}
          onDataChanged={() => void loadSummary()}
        />
      )}
    </div>
  );
};
