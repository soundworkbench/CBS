import React, { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, Boxes, ChevronRight, Compass, PanelLeftIcon, ShieldAlert, ShieldCheck, type LucideIcon } from 'lucide-react';
import { resolveWorkbenchNavIcon } from '@soundworkbench/workbench-kit';
import type { GtmSubTab } from '../../shared/gtm';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { scrollIntoNearestView } from '../hooks/motionPreferences';
import type { PlmTabKey } from '../plm/usePlmWorkspaceState';
import type { InsightsSubTab } from './insightNavigation';
import { governanceItems, NAV_GROUPS, type NavGroupKey, type NavItem, type NavKey } from './workbenchNavigation';

export { NAV_GROUPS, type NavKey } from './workbenchNavigation';

const governanceIcons = { access: ShieldCheck, overview: Compass, sunset: ShieldAlert, escalation: BellRing };

export function WorkbenchBrandMark({ className = 'ops-logo-mark' }: { className?: string }) {
  return <Boxes className={className} aria-hidden="true" />;
}

export interface SidebarProps {
  inset?: boolean;
  slot?: HTMLElement | null;
  theme?: 'light' | 'dark';
  inShell?: boolean;
  activeNav: NavKey;
  activePlmTab?: PlmTabKey;
  activeGtmSubTab?: GtmSubTab;
  activeInsightsSubTab?: InsightsSubTab;
  collapsed: boolean;
  insightsBadgeCount?: number;
  onSelectNav: (nav: NavKey) => void;
  onSelectGtmTab?: (tab: GtmSubTab) => void;
  onSelectInsightsTab?: (tab: InsightsSubTab) => void;
  onSelectPlmTab?: (tab: PlmTabKey) => void;
  onBrandHome: () => void;
  onToggleSide: () => void;
}

export function LegacyNavigation({
  slot,
  inset = Boolean(slot),
  theme,
  inShell = false,
  activeNav,
  activePlmTab = 'bom',
  activeGtmSubTab = 'gtm-launch',
  activeInsightsSubTab = 'recommendations',
  collapsed: requestedCollapse,
  insightsBadgeCount = 0,
  onSelectNav,
  onSelectPlmTab,
  onSelectGtmTab,
  onSelectInsightsTab,
  onBrandHome,
  onToggleSide,
}: SidebarProps) {
  const [standaloneCompact, setStandaloneCompact] = useState(false);
  useLayoutEffect(() => {
    if (inset) return;
    const medium = window.matchMedia?.('(min-width: 761px) and (max-width: 1180px)');
    const mobile = window.matchMedia?.('(max-width: 760px)');
    const update = () => setStandaloneCompact(Boolean(medium?.matches || (requestedCollapse && !mobile?.matches)));
    update();
    medium?.addEventListener('change', update);
    mobile?.addEventListener('change', update);
    return () => {
      medium?.removeEventListener('change', update);
      mobile?.removeEventListener('change', update);
    };
  }, [inset, requestedCollapse]);
  const collapsed = inset ? requestedCollapse : standaloneCompact;
  const { capabilities, roles } = useWorkbenchCapabilities();
  const activeTabs: Partial<Record<NavKey, string>> = {
    plm: `plm:${activePlmTab}`,
    gtm: activeGtmSubTab,
    insights: 'insights',
  };
  const activeNavId = activeTabs[activeNav] ?? activeNav;
  const activeGroup = NAV_GROUPS.find((group) => group.items.some((item) => item.id === activeNavId))?.key;
  const [expanded, setExpanded] = useState<ReadonlySet<NavGroupKey>>(
    () =>
      new Set(
        NAV_GROUPS.filter((group) => group.items.length > 0 && (!group.defaultCollapsed || group.key === activeGroup)).map(
          (group) => group.key,
        ),
      ),
  );
  const [flyout, setFlyout] = useState<{ group: NavGroupKey; anchor: HTMLButtonElement; style: CSSProperties } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const flyoutRef = useRef<HTMLUListElement>(null);
  const idPrefix = useId();

  useLayoutEffect(() => {
    if (activeGroup) {
      setExpanded((open) => open.has(activeGroup) ? open : new Set(open).add(activeGroup));
    }
  }, [activeGroup, activeNavId]);

  const activeGroupOpen = activeGroup && expanded.has(activeGroup);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const currentItem = nav?.querySelector<HTMLElement>('.rd-nav-item[aria-current="page"]');
    const currentGroup = nav?.querySelector<HTMLElement>('.rd-nav-toggle[data-active="true"]');
    const target = currentItem?.getClientRects().length ? currentItem : currentGroup;
    if (target?.getClientRects().length) scrollIntoNearestView(target);
  }, [activeNavId, collapsed, activeGroupOpen, slot]);

  useEffect(() => {
    setFlyout(null);
  }, [collapsed, slot, activeNavId]);

  useEffect(() => {
    if (!flyout) return;
    const menu = flyoutRef.current;
    (menu?.querySelector<HTMLButtonElement>('[aria-current="page"]') ??
      menu?.querySelector<HTMLButtonElement>('button'))?.focus({ preventScroll: true });
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !flyoutRef.current?.contains(event.target) && !flyout.anchor.contains(event.target)) {
        setFlyout(null);
      }
    };
    const close = () => setFlyout(null);
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('resize', close);
    };
  }, [flyout]);

  function select(item: NavItem) {
    flyout?.anchor.focus({ preventScroll: true });
    setFlyout(null);
    if (item.insightsSubTab && onSelectInsightsTab) onSelectInsightsTab(item.insightsSubTab);
    else if (item.gtmSubTab && onSelectGtmTab) onSelectGtmTab(item.gtmSubTab);
    else if (item.plmTab && onSelectPlmTab) onSelectPlmTab(item.plmTab);
    else onSelectNav(item.navKey);
    const shell = navRef.current?.closest('.sw-shell-inset');
    if (shell?.querySelector('.sw-inset-sidebar[data-open="true"]')) {
      shell.querySelector<HTMLButtonElement>('.sw-sidebar-toggle')?.click();
      shell.querySelector<HTMLButtonElement>('.sw-sidebar-toggle')?.focus({ preventScroll: true });
    }
  }

  function renderItem(item: NavItem, Icon?: LucideIcon) {
    return (
      <li key={item.id}>
        <button
          type="button"
          className="rd-nav-item ops-nav-btn"
          data-nav={item.navKey}
          data-nav-id={item.id}
          data-plm-tab={item.plmTab}
          aria-current={item.id === activeNavId ? 'page' : undefined}
          aria-label={item.label}
          title={item.label}
          onClick={() => select(item)}
        >
          {Icon && <Icon size={16} aria-hidden="true" />}
          <span className="rd-nav-label">{item.label}</span>
        </button>
      </li>
    );
  }

  const navigation = (
    <nav className={`rd-navigation ${inset ? 'sw-rd-root cry-rd-root' : ''}`} id="sideNav" ref={navRef}
      data-theme={inset ? theme : undefined} data-narrow={collapsed} aria-label="工作台视图">
      <div className="rd-nav-section">
        <div className="rd-nav-heading">主流程</div>
        <ul className="rd-nav-list">
          {NAV_GROUPS.map((group) => {
            const id = `${idPrefix}-${group.key}`;
            const Icon = resolveWorkbenchNavIcon(group.icon, group.key);
            if (group.items.length === 0) {
              const isLeafActive = activeNav === group.key;
              return (
                <li key={group.key}>
                  <button
                    type="button"
                    className="rd-nav-item ops-nav-btn"
                    data-nav={group.key}
                    data-nav-id={group.key}
                    aria-current={isLeafActive ? 'page' : undefined}
                    aria-label={group.key === 'insights' && insightsBadgeCount > 0
                      ? `${group.label}，待处理建议 ${insightsBadgeCount} 项` : group.label}
                    title={group.label}
                    onClick={() => select({ id: group.key, navKey: group.key as NavKey, label: group.label })}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span className="rd-nav-label">{group.label}</span>
                    {group.key === 'insights' && insightsBadgeCount > 0 && (
                      <span className="rd-nav-count" data-insights-badge="true" aria-hidden="true">{insightsBadgeCount}</span>
                    )}
                  </button>
                </li>
              );
            }
            const isOpen = collapsed ? flyout?.group === group.key : expanded.has(group.key);
            return (
              <li key={group.key}>
                <button type="button" className="rd-nav-item rd-nav-toggle" data-nav-group={group.key}
                  data-active={activeGroup === group.key} aria-expanded={isOpen} aria-controls={id}
                  aria-label={group.key === 'insights' && insightsBadgeCount > 0
                    ? `${group.label}，待整改 P0/P1 共 ${insightsBadgeCount} 项` : group.label}
                  title={group.label}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && flyout?.group === group.key) {
                      event.stopPropagation();
                      setFlyout(null);
                    }
                  }}
                  onClick={(event) => {
                    if (!collapsed) {
                      setExpanded((open) => {
                        const next = new Set(open);
                        if (next.has(group.key)) next.delete(group.key);
                        else next.add(group.key);
                        return next;
                      });
                      return;
                    }
                    const anchor = event.currentTarget;
                    const { right, top } = anchor.getBoundingClientRect();
                    setFlyout(isOpen ? null : {
                      group: group.key, anchor,
                      style: { left: right + 8, top: Math.min(top, Math.max(8, window.innerHeight - group.items.length * 32 - 24)) },
                    });
                  }}>
                  <Icon size={16} aria-hidden="true" />
                  <span className="rd-nav-label">{group.label}</span>
                  {group.key === 'insights' && insightsBadgeCount > 0 && (
                    <span className="rd-nav-count" data-insights-badge="true" aria-hidden="true">{insightsBadgeCount}</span>
                  )}
                  <ChevronRight className="rd-nav-chevron" size={14} aria-hidden="true" />
                </button>
                <ul id={id} className={collapsed ? 'rd-nav-flyout' : 'rd-nav-sublist'} hidden={!isOpen}
                  ref={collapsed && isOpen ? flyoutRef : undefined}
                  style={collapsed && isOpen ? flyout?.style : undefined}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && flyout) {
                      event.stopPropagation();
                      flyout.anchor.focus({ preventScroll: true });
                      setFlyout(null);
                    }
                  }}>
                  {group.items.map((item) => renderItem(item))}
                </ul>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="rd-nav-section ops-sidebar-foot">
        <div className="rd-nav-heading">治理</div>
        <ul className="rd-nav-list">
          {governanceItems({ ...capabilities, roles }).map((item) => renderItem(item, governanceIcons[item.id]))}
        </ul>
      </div>
    </nav>
  );

  // A granted host navigation model replaces this legacy fallback entirely.
  // Portal only the markup so replacing the host slot preserves the open groups.
  if (slot) return createPortal(navigation, slot);
  if (inset) return navigation;

  return (
    <section className="ops-sidebar" data-in-shell={inShell || undefined} aria-label="主导航">
      <div className="ops-sidebar-head">
        {inShell ? <span className="ops-sidebar-domain">研发</span> : (
          <a className="ops-logo" href="#projects" id="brandHome" aria-label="研发工作台" title="研发工作台"
            onClick={(event) => { event.preventDefault(); onBrandHome(); }}>
            <WorkbenchBrandMark />
            <span className="ops-logo-title">研发工作台</span>
          </a>
        )}
        <button type="button" className="ops-icon-btn ops-side-toggle" id="btnToggleSide"
          aria-label="收起或展开侧栏" title="收起/展开侧栏" onClick={onToggleSide}>
          <PanelLeftIcon size={16} strokeWidth={1.6} aria-hidden="true" />
        </button>
      </div>
      {navigation}
    </section>
  );
}

export { LegacyNavigation as Sidebar };
