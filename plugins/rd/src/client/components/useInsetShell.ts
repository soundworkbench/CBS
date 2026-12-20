import { useViewer } from '../viewer';
import { useLayoutEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { WorkbenchCapabilities } from '../../shared/access-control';
import { RD_SHELL_DOMAIN, rdSettingsNavigation } from '../../shared/shell-domain';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';

type Theme = 'light' | 'dark';

function themeFrom(element?: Element | null): Theme | undefined {
  const theme = element?.getAttribute('data-theme');
  return theme === 'light' || theme === 'dark' ? theme : undefined;
}

export function useDocumentTheme() {
  const [theme, setTheme] = useState<Theme>();
  useLayoutEffect(() => {
    const html = document.documentElement;
    const update = () => setTheme(themeFrom(html) ?? (html.classList.contains('dark') ? 'dark' : undefined));
    const observer = new MutationObserver(update);
    observer.observe(html, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    update();
    return () => observer.disconnect();
  }, []);
  return theme;
}

export function useInsetShell(shell?: Element | null) {
  const documentTheme = useDocumentTheme();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [shellCollapsed, setShellCollapsed] = useState(false);
  const [shellTheme, setShellTheme] = useState<Theme>();

  useLayoutEffect(() => {
    if (!shell) {
      setSlot(null);
      setShellTheme(undefined);
      return;
    }
    const desktop = window.matchMedia?.('(min-width: 960px)');
    let currentSlot: HTMLElement | null = null;
    let sidebar: Element | null = null;
    const attributes = new MutationObserver(() => update());
    const update = () => {
      const nextSidebar = shell.querySelector('.sw-inset-sidebar');
      if (sidebar !== nextSidebar) {
        sidebar = nextSidebar;
        children.disconnect();
        children.observe(shell, { childList: true });
        if (sidebar) children.observe(sidebar, { childList: true });
      }
      const nextSlot = shell.querySelector<HTMLElement>('#sw-inset-sidebar-slot');
      if (nextSlot !== currentSlot) {
        currentSlot = nextSlot;
        attributes.disconnect();
        attributes.observe(shell, { attributes: true, attributeFilter: ['data-theme'] });
        if (nextSlot) {
          attributes.observe(nextSlot, { attributes: true, attributeFilter: ['data-collapsed'] });
          if (nextSlot.parentElement) {
            attributes.observe(nextSlot.parentElement, { attributes: true, attributeFilter: ['data-collapsed'] });
          }
        }
      }
      setSlot(nextSlot);
      setShellTheme(themeFrom(shell));
      const collapsed = nextSlot?.getAttribute('data-collapsed') ?? nextSlot?.parentElement?.getAttribute('data-collapsed');
      setShellCollapsed((desktop?.matches ?? true) && collapsed === 'true');
    };
    // The host can attach or replace its slot after mounting the domain.
    const children = new MutationObserver(update);
    children.observe(shell, { childList: true });
    attributes.observe(shell, { attributes: true, attributeFilter: ['data-theme'] });
    const onCollapse = (event: Event) => {
      const collapsed = (event as CustomEvent<{ collapsed?: unknown }>).detail?.collapsed;
      if (!currentSlot || typeof collapsed !== 'boolean') return;
      setShellCollapsed((desktop?.matches ?? true) && collapsed);
    };
    window.addEventListener('sw:sidebar-collapse', onCollapse);
    desktop?.addEventListener('change', update);
    update();
    return () => {
      children.disconnect();
      attributes.disconnect();
      window.removeEventListener('sw:sidebar-collapse', onCollapse);
      desktop?.removeEventListener('change', update);
    };
  }, [shell]);

  return { slot, shellCollapsed, shellTheme: documentTheme ?? shellTheme };
}

interface Link {
  key: string;
  path: string;
  label: string;
}

function matchesLink(actual: Link, expected: Link) {
  return actual?.key === expected.key && actual.path === expected.path && actual.label === expected.label;
}

function hasNavigation(
  payload: unknown,
  capabilities: Pick<WorkbenchCapabilities, 'canManageAccess' | 'canViewBlueprint'> & {
    canManageGovernance?: boolean;
    roles?: readonly string[];
  },
) {
  if (!payload || typeof payload !== 'object' || !('viewerKey' in payload)
    || typeof payload.viewerKey !== 'string' || !payload.viewerKey.trim()
    || !('domains' in payload) || !Array.isArray(payload.domains)) return false;

  const rd = payload.domains.find((domain) => domain?.id === RD_SHELL_DOMAIN.id);
  if (!Array.isArray(rd?.menus) || !Array.isArray(rd.settings)) return false;
  const { menus, settings } = rdSettingsNavigation(capabilities);
  return rd.settings.length === settings.length
    && settings.every((item) => rd.settings.some((entry: Link & { scope: string }) =>
      matchesLink(entry, item) && entry.scope === item.scope))
    && menus.every((menu) => {
      const group = rd.menus.find((entry: Link) => matchesLink(entry, menu));
      if (!group) return false;
      if (!('children' in menu) || !menu.children?.length) {
        return !group.children?.length;
      }
      return Array.isArray(group.children) && menu.children.every((child) =>
        group.children.some((entry: Link) => matchesLink(entry, child)));
    });
}

// viewerKey 是宿主的不透明标识。只在当前会话和插槽内使用已过滤的响应，不缓存到注册表。
export function useShellNavigation(slot: HTMLElement | null, apiClient: APIClientLike | null, userId?: string) {
  const profile = useWorkbenchCapabilities();
  const viewer = useViewer();
  const [confirmed, setConfirmed] = useState<boolean | null>(null);

  useLayoutEffect(() => {
    setConfirmed(null);
    if (viewer || !slot || !apiClient?.request || !profile.userId || profile.userId !== userId) return;
    let active = true;
    async function check(client: APIClientLike) {
      try {
        const response = await client.request({ url: 'workbenchShell:bootstrap', method: 'GET' });
        if (active) {
          setConfirmed((!response.status || response.status === 200)
            && hasNavigation(response.data?.data, { ...profile.capabilities, roles: profile.roles }));
        }
      } catch {
        // 引导不可用时保留已按研发权限过滤的本地导航。
        if (active) setConfirmed(false);
      }
    }
    void check(apiClient);
    return () => { active = false; };
  }, [slot, apiClient, profile, userId, viewer]);

  if (!slot) return false;
  // 插槽一旦有内容，外壳就会隐藏已展开的菜单。权限加载期间保留当前会话的完整菜单。
  if (viewer) {
    if (profile.loading) {
      return hasNavigation(viewer.bootstrap, { canManageAccess: false, canViewBlueprint: false, canManageGovernance: false })
        || hasNavigation(viewer.bootstrap, { canManageAccess: false, canViewBlueprint: true, canManageGovernance: false })
        || hasNavigation(viewer.bootstrap, { canManageAccess: false, canViewBlueprint: true, canManageGovernance: true })
        || hasNavigation(viewer.bootstrap, { canManageAccess: true, canViewBlueprint: true, canManageGovernance: true });
    }
    return profile.userId === viewer.viewerKey
      && hasNavigation(viewer.bootstrap, { ...profile.capabilities, roles: profile.roles });
  }
  if (confirmed !== null) return confirmed;
  // 旧外壳可能只提供空插槽，此时仍需立即显示本地导航。
  const pending = apiClient?.request && (profile.loading || (profile.userId && profile.userId === userId));
  return Boolean(pending && slot.closest('.sw-inset-sidebar')?.querySelector('.sw-sidebar-nav a[href^="/plm/"], .sw-sidebar-nav a[href^="/rd/"]'));
}
