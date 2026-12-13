import { Button, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  BookOpen,
  Lock,
  RefreshCw,
  Rocket,
  Swords,
  Target,
} from 'lucide-react';
import { GTM_SUB_TAB_LABELS, type GtmSubTab, type GtmSummaryResponse } from '../../shared/gtm/index';
import { useGtmApi, type GtmApiClient } from './gtmApi';
import { gtmStyles as styles, gtmButton, gtmGrid } from './gtmStyles';
import { GtmFirstOrdersPanel } from './GtmFirstOrdersPanel';
import { GtmLaunchPanel } from './GtmLaunchPanel';
import { GtmSalesKitPanel } from './GtmSalesKitPanel';
import { GtmValuePropPanel } from './GtmValuePropPanel';

export interface GtmHubViewProps {
  /**
   * Controlled sub-tab for direct Sidebar menu integration (`gtm-launch` | `gtm-value-prop` | `gtm-sales-kit` | `gtm-first-orders`).
   */
  canWrite?: boolean;
  onToggleMobileNav?: () => void;
  activeSubTab?: GtmSubTab;
  navigationInSidebar?: boolean;
  defaultSubTab?: GtmSubTab;
  onSubTabChange?: (tab: GtmSubTab) => void;
  apiClient?: APIClientLike | null;
  api?: GtmApiClient;
}

const GTM_TAB_META: ReadonlyArray<{
  key: GtmSubTab;
  subtitle: string;
  Icon: typeof Rocket;
}> = [
  {
    key: 'gtm-launch',
    subtitle: '营销二级计划 × 6 域就绪矩阵 × IPD 里程碑对齐',
    Icon: Rocket,
  },
  {
    key: 'gtm-value-prop',
    subtitle: '$APPEALS 8 维对比 × FFAB 卖点卡 × 竞品攻防卡',
    Icon: Swords,
  },
  {
    key: 'gtm-sales-kit',
    subtitle: '六五六资料矩阵 × 一纸禅字数核验 × 内部 FAQ 红线锁',
    Icon: BookOpen,
  },
  {
    key: 'gtm-first-orders',
    subtitle: 'PLMM 老客户新产品漏斗 × 满三单收归货架 × Win/Loss',
    Icon: Target,
  },
];

export const GtmHubView: React.FC<GtmHubViewProps> = ({
  canWrite = true,
  onToggleMobileNav,
  activeSubTab,
  navigationInSidebar = false,
  defaultSubTab = 'gtm-launch',
  onSubTabChange,
  apiClient,
  api: explicitApi,
}) => {
  const hookApi = useGtmApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [internalTab, setInternalTab] = useState<GtmSubTab>(activeSubTab ?? defaultSubTab);
  const currentTab: GtmSubTab = activeSubTab ?? internalTab;

  const [summary, setSummary] = useState<GtmSummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  useEffect(() => {
    if (activeSubTab) {
      setInternalTab(activeSubTab);
    }
  }, [activeSubTab]);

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

  const handleSelectTab = (tab: GtmSubTab) => {
    if (activeSubTab === undefined) {
      setInternalTab(tab);
    }
    onSubTabChange?.(tab);
  };

  const activeMeta = GTM_TAB_META.find((t) => t.key === currentTab) ?? GTM_TAB_META[0]!;

  return (
    <div
      style={styles.root}
      data-gtm-hub-root="true"
      data-gtm-active-subtab={currentTab}
    >
      <WorkbenchPageHeader
        title={navigationInSidebar ? `GTM · ${GTM_SUB_TAB_LABELS[currentTab]}` : 'GTM 商业化与上市协同中心'}
        description={navigationInSidebar ? undefined : activeMeta.subtitle}
        actions={<>
          {onToggleMobileNav && <button type="button" className="ops-icon-btn ops-mobile-toggle"
            aria-label="展开导航菜单" onClick={onToggleMobileNav}>☰</button>}
          {!navigationInSidebar && <Button variant="outline" disabled={summaryLoading}
            aria-busy={summaryLoading} onClick={() => void loadSummary()}>
            <RefreshCw style={styles.icon} />刷新总览
          </Button>}
        </>}
      />
      {!navigationInSidebar && <div style={styles.card}>
        <div style={{ ...gtmGrid(150), marginTop: 12 }}>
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

        {/* 4-SubTab Navigation Strip */}
        <TabList
          style={styles.tabBar}
          aria-label="GTM 商业化子板块"
        >
          {GTM_TAB_META.map(({ key, Icon }) => {
            const active = currentTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                data-gtm-subtab-btn={key}
                onClick={() => handleSelectTab(key)}
                style={gtmButton(active ? 'primary' : 'neutral')}
              >
                <Icon style={styles.icon} />
                <span>{GTM_SUB_TAB_LABELS[key]}</span>
              </button>
            );
          })}
        </TabList>
      </div>}

      {/* Active Sub-Panel */}
      {currentTab === 'gtm-launch' && (
        <GtmLaunchPanel api={api} canWrite={canWrite} onDataChanged={() => void loadSummary()} />
      )}
      {currentTab === 'gtm-value-prop' && (
        <GtmValuePropPanel api={api} canWrite={canWrite} onDataChanged={() => void loadSummary()} />
      )}
      {currentTab === 'gtm-sales-kit' && (
        <GtmSalesKitPanel api={api} canWrite={canWrite} onDataChanged={() => void loadSummary()} />
      )}
      {currentTab === 'gtm-first-orders' && (
        <GtmFirstOrdersPanel api={api} canWrite={canWrite} onDataChanged={() => void loadSummary()} />
      )}
    </div>
  );
};
