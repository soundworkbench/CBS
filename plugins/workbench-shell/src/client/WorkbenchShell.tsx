import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Bell, Calculator, Check, ChevronDown, FileText, House,
  KeyRound, Layers, Lock, LogOut, Map as MapIcon, MessageSquarePlus, Monitor, Moon, RefreshCw, Settings, Sun, SunMoon, X,
  ShieldCheck, SlidersHorizontal, Users, type LucideIcon,
} from 'lucide-react';
import { DomainIcon, DomainIconShapes, hasDomainIcon } from './domain-icons';
import {
  cn, isRequestCancellation, SidebarProvider, Sidebar, SidebarInset, SidebarTrigger, useSidebar,
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator,
  Popover, PopoverTrigger, PopoverContent,
  Command, CommandDialog, CommandInput, CommandList, Sheet, SheetContent, SheetHeader,
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogClose, Badge, Button,
  WorkbenchSidebarNav, WorkbenchPendingCard, WorkbenchSearchResultCard, WorkbenchEmpty,
} from '@soundworkbench/workbench-kit';
import { maintainWorkbenchTitle } from './document-title';
import styles from '@workbench-shell/style';
import { readStorage, useMedia, writeStorage } from './shell-state';
import { useCurrentUserContext } from '@nocobase/client';
import { suspendRuntimeTheme } from './runtime-theme';
import { inChinese, isBusinessDomain, workbenchScope } from '../shared/catalog';
import { DESIGN_SYSTEM_DOMAIN_ID, designAccessRole, designSystemDomains, isDesignOnlyViewer, isDesignSystemPath } from '../shared/design-system';
import { workbenchRegistry } from '../shared/browser-registry';
import { pendingAggregateSchema } from './recovery';
import { PENDING_TTL_MS, pendingScopeKey, summarizePendingItems } from '../shared/pending-dedupe';
import { isPriceFreeSearchResult } from '../shared/search-privacy';
import { loadPluginChunk } from './dialog-loader';
import { collectFeedbackContext, listenForFeedbackErrors } from './feedback-diagnostics';
import type { ShellMcpApi } from './McpAccessDialog';
import type { ShellAdminApi } from './AdminCenterDialog';
import type {
  ShellAdapterActor, ShellBootstrap, ShellPendingSummary, ShellPreferences,
  ShellSearchResult, WorkbenchDomain, WorkbenchRegistration,
} from '../shared/registration';
import {
  menuLinks, invokePrefetch, invokePending, invokeSearch, pathWithin, shellPath, shellSearchResultSchema,
} from '../shared/validation-lite';

type DialogProps = { chinese: boolean; close(): void; trigger: React.RefObject<HTMLButtonElement> };

function lazyDialog<Props extends DialogProps>(load: () => Promise<React.ComponentType<Props>>) {
  return function LazyDialog(props: Props) {
    const [Component, setComponent] = useState<React.ComponentType<Props>>();
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = React.useReducer(n => n + 1, 0);
    useEffect(() => {
      let active = true;
      load().then(component => {
        if (active) setComponent(() => component);
      }).catch(() => { if (active) setFailed(true); });
      return () => { active = false; };
    }, [attempt]);
    if (Component) return <Component {...props} />;
    const { chinese, close, trigger } = props;
    return <Dialog open onOpenChange={open => { if (!open) { close(); trigger.current?.focus(); } }}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} onCloseAutoFocus={event => event.preventDefault()}>
        <DialogTitle>{failed ? (chinese ? '加载失败' : 'Could not load dialog') : (chinese ? '正在加载…' : 'Loading…')}</DialogTitle>
        {failed && <Button onClick={() => { setFailed(false); retry(); }}>{chinese ? '重试' : 'Retry'}</Button>}
        <DialogClose className="sw-modal-close" aria-label={chinese ? '关闭' : 'Close'}><X size={16} aria-hidden /></DialogClose>
      </DialogContent>
    </Dialog>;
  };
}

const McpAccessDialog = lazyDialog(() => loadPluginChunk('mcp').then(m => m.McpAccessDialog));
const FeedbackDialog = lazyDialog(() => loadPluginChunk('feedback').then(m => m.FeedbackDialog));
const AdminCenterDialog = lazyDialog(() => loadPluginChunk('admin').then(m => m.AdminCenterDialog));

function isChineseLocale(locale?: string): boolean {
  return typeof locale === 'string' && locale.trim()
    ? locale.trim().toLowerCase().startsWith('zh')
    : inChinese;
}

export function shellWords(chinese: boolean) {
  return chinese ? {
    workspace: '切换工作台', settings: '设置', systemSettings: '系统设置', systemGovernance: '系统与治理',
    personalTools: '我的工具', workbenchGovernance: '工作台与治理',
    preferences: '默认首页', defaultHomeHint: '选择登录后默认进入的工作台', mcpAccess: 'MCP 接入', systemBlueprint: '系统蓝图', feedback: '问题反馈', adminCenter: '系统管理', admin: '管理员', member: '成员', appearance: '外观主题', search: '全局搜索', placeholder: '搜索菜单、产品型号、物料或实体编号',
    start: '快捷操作', noResults: '未找到匹配结果', searchFailed: '部分搜索结果暂不可用', loading: '正在搜索…', result: '搜索结果',
    pending: '待办', inbox: '待办收件箱', noPending: '暂无待办', all: '全部', filterByWorkbench: '按工作台筛选待办', close: '关闭', profile: '个人信息', defaultHome: '默认首页',
    description: '管理首页、主题和已授权的设置。', roleDefault: '按岗位自动选择', theme: '主题', system: '跟随系统', light: '浅色', dark: '深色',
    logout: '退出登录', confirm: '确定退出当前账号？', cancel: '取消', saveFailed: '保存失败，请重试',
    signOutFailed: '退出失败，请重试', move: '选择', open: '打开', dismiss: '关闭',
    denied: '无权访问该工作台', deniedDetail: '当前账号角色未开放该工作台的访问权限，请切换到已授权的工作台继续操作。',
    returnHome: '返回默认工作台',
    collapse: '折叠侧栏', expand: '展开侧栏',
  } : {
    workspace: 'Switch workbench', settings: 'Settings', systemSettings: 'System settings', systemGovernance: 'System & governance',
    personalTools: 'My tools', workbenchGovernance: 'Workbench & governance',
    preferences: 'Default home', defaultHomeHint: 'Choose the default workbench after sign-in', mcpAccess: 'MCP access', systemBlueprint: 'System blueprint', feedback: 'Feedback', adminCenter: 'System admin', admin: 'Admin', member: 'Member', appearance: 'Appearance', search: 'Global search',
    placeholder: 'Search menus, models, parts or entity IDs',
    start: 'Quick actions', noResults: 'No matching results', searchFailed: 'Some search results are unavailable', loading: 'Searching…',
    result: 'Search results', pending: 'Inbox', inbox: 'Pending inbox', noPending: 'No pending items', all: 'All', filterByWorkbench: 'Filter pending items by workbench', close: 'Close',
    profile: 'Profile', defaultHome: 'Default home', roleDefault: 'Choose by role', theme: 'Theme',
    description: 'Manage your home, theme and available settings.', system: 'System', light: 'Light', dark: 'Dark', logout: 'Sign out', confirm: 'Sign out of this account?',
    cancel: 'Cancel', saveFailed: 'Could not save preferences', signOutFailed: 'Could not sign out',
    move: 'Select', open: 'Open', dismiss: 'Close',
    denied: 'Access denied', deniedDetail: 'Your role does not have access to this workbench. Switch to an authorized workbench to continue.',
    returnHome: 'Return to default workbench',
    collapse: 'Collapse sidebar', expand: 'Expand sidebar',
  };
}
type ShellWords = ReturnType<typeof shellWords>;

const iconPaths = {
  search: 'm21 21-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  close: 'm6 6 12 12M6 18 18 6',
  inbox: 'M4 5h16l2 11v3H2v-3L4 5Zm-2 9h6l2 3h4l2-3h6',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-14a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  folder: 'M3 19h18V7H11L9 5H3v14Z',
  check: 'm5 12 4 4L19 6',
  switch: 'm8 9 4-4 4 4m-8 6 4 4 4-4',
};
type IconName = keyof typeof iconPaths;

function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={iconPaths[name]} /></svg>;
}

export interface ShellApi extends ShellMcpApi, ShellAdminApi {
  fresh?(): boolean;
  canInvoke?(): boolean;
  current?(): boolean;
  pending?(signal: AbortSignal): Promise<unknown>;
  search(query: string, signal: AbortSignal): Promise<ShellSearchResult[]>;
  save(preferences: Partial<ShellPreferences>, signal?: AbortSignal): Promise<ShellPreferences>;
  signOut(): Promise<void>;
}

type Overlay = 'switcher' | 'search' | 'inbox' | 'profile' | 'preferences' | 'mcp' | 'feedback' | 'admin';
type DisplayResult = ShellSearchResult & { action?: Overlay; icon?: IconName };
const EMPTY_RESULTS: DisplayResult[] = [];
const useBrowserEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// Local menus can update independently of the provider. Render with a pure
// read and publish changes during layout, before the next paint.
function useLiveFrame(api: ShellApi) {
  useBrowserEffect(() => { api.current?.(); });
  return api.fresh?.() !== false;
}

type Prefetch = (path: string) => void;

function usePrefetch(domains: WorkbenchDomain[], registrations: readonly WorkbenchRegistration[], api: ShellApi) {
  const recent = useMemo(() => new Map<string, number>(), [domains, registrations, api]);
  const live = useRef(false);
  useBrowserEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  return (path: string) => {
    const domain = domains.find(item => path === item.basePath || menuLinks(item.menus).some(link => link.path === path));
    const entry = domain && registrations.find(item => item.id === domain.id && item.basePath === domain.basePath);
    if (!entry?.prefetch || !pathWithin(path, entry.basePath)) return;
    const now = Date.now();
    if (now - (recent.get(path) ?? -Infinity) < 800) return;
    const valid = workbenchRegistry.identityV1?.capture();
    if (valid === null) return;
    const current = () => live.current && workbenchRegistry.getSnapshot().includes(entry) &&
      (api.canInvoke ?? api.current)?.() !== false && (!valid || valid());
    if (!current()) return;
    recent.set(path, now);
    void invokePrefetch(entry, entry.prefetch, current, path).catch(() => {
      // Speculation must never interrupt navigation. The page owns visible errors.
    });
  };
}

const fallbackDomainIcons: Record<string, LucideIcon> = {
  ifs: Calculator,
  hrm: Users,
  capability: Layers,
};

function isPlatformDomain(domain: WorkbenchDomain) {
  return domain.group === 'enabling' || domain.id === 'platform';
}

export function sanitizeBrandLogoUrl(url?: string): string | undefined {
  if (typeof url !== 'string' || /[\u0000-\u001f\u007f]/.test(url)) return undefined;
  const trimmed = url.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return undefined;
  if (/\s/.test(trimmed)) return undefined;
  return trimmed;
}

function TeamSwitcherMenu({ domains, current, prefetch, words, brandName }: {
  domains: WorkbenchDomain[]; current?: WorkbenchDomain; prefetch: Prefetch; words: ShellWords; brandName?: string;
}) {
  const order = ['hub', 'insights', 'planning', 'rd', 'isc', 'm2c', 'itr', 'ifs', 'hrm', 'capability', 'design', 'platform'];
  const rank = (domain: WorkbenchDomain) => {
    const index = order.indexOf(domain.id);
    return index === -1 ? order.length : index;
  };
  const businessDomains = domains.filter((domain) => !isPlatformDomain(domain)).sort((a, b) => rank(a) - rank(b));
  const platformDomains = domains.filter(isPlatformDomain).sort((a, b) => rank(a) - rank(b));

  const renderEntry = (domain: WorkbenchDomain) => {
    const FallbackIcon = fallbackDomainIcons[domain.id];
    const isCurrent = current?.id === domain.id;
    return (
      <DropdownMenuItem asChild key={domain.id} className="p-0 text-[13px] leading-[18px]">
        <a
          className={cn(
            'sw-domain-link flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-[13px] leading-[18px] outline-none',
            isCurrent && 'bg-accent font-medium text-accent-foreground'
          )}
          href={domain.basePath}
          onMouseEnter={() => prefetch(domain.basePath)}
          onFocus={() => prefetch(domain.basePath)}
          aria-current={isCurrent ? 'page' : undefined}
          data-active={isCurrent || undefined}
        >
          <span
            className="sw-domain-icon flex size-6 shrink-0 items-center justify-center"
            aria-hidden="true"
            data-sw-domain={domain.id}
            data-active={isCurrent ? 'true' : 'false'}
          >
            {hasDomainIcon(domain.id)
              ? <DomainIcon domain={domain.id} size={14} />
              : FallbackIcon
                ? <FallbackIcon size={14} strokeWidth={1.75} aria-hidden />
                : <DomainIcon domain="master" size={14} />}
          </span>
          <span className="flex-1 truncate">{domain.shortName || domain.displayTitle}</span>
          {isCurrent && <Check size={14} strokeWidth={2} className="ml-auto shrink-0 text-primary" aria-hidden />}
        </a>
      </DropdownMenuItem>
    );
  };

  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">{brandName || words.workspace}</DropdownMenuLabel>
      {businessDomains.map(renderEntry)}
      {businessDomains.length > 0 && platformDomains.length > 0 && <DropdownMenuSeparator />}
      {platformDomains.map(renderEntry)}
    </>
  );
}

function SearchDialog({ domains, registrations, api, actor, close, change, shortcut, go, words }: {
  domains: WorkbenchDomain[]; registrations: readonly WorkbenchRegistration[]; api: ShellApi; actor?: ShellAdapterActor;
  close: () => void; change: (panel: Overlay) => void; shortcut: string; go(path: string): void; words: ShellWords;
}) {
  const [input, setInput] = useState('');
  const [remote, setRemote] = useState<{ query: string; results: DisplayResult[]; failed: boolean }>();
  const query = input.trim().toLocaleLowerCase();
  const quick: DisplayResult[] = [
    { id: 'switch', label: words.workspace, path: domains[0]!.basePath, action: 'switcher', icon: 'grid' },
    { id: 'inbox', label: words.inbox, path: domains[0]!.basePath, action: 'inbox', icon: 'inbox' },
  ];
  useBrowserEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (api.current?.() === false) return;
      const browserAdapters = registrations.filter((registration) => registration.searchAdapter &&
        domains.some((domain) => domain.id === registration.id && domain.basePath === registration.basePath));
      const outcomes = await Promise.allSettled([
        api.search(query, controller.signal).then((results) =>
          results.filter(item => shellSearchResultSchema.safeParse(item).success &&
            domains.some(({ basePath }) => pathWithin(item.path, basePath)))),
        ...browserAdapters.map(async (domain) => {
          if (api.current?.() === false) return [];
          const valid = () =>
            !controller.signal.aborted && workbenchRegistry.getSnapshot().includes(domain) &&
            (api.canInvoke ?? api.current)?.() !== false;
          return (await (actor
            ? invokeSearch(domain, domain.searchAdapter!, valid, query, controller.signal, actor)
            : invokeSearch(domain, domain.searchAdapter!, valid, query, controller.signal)))
            .filter(({ path }) => pathWithin(path, domain.basePath));
        }),
      ]);
      if (!controller.signal.aborted && api.current?.() !== false) {
        setRemote({
          query, results: outcomes.flatMap((entry) => entry.status === 'fulfilled' ? entry.value : []),
          failed: outcomes.some((entry) => entry.status === 'rejected' && !isRequestCancellation(entry.reason)),
        });
      }
    }, 160);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [api, actor, domains, query, registrations]);
  if (!useLiveFrame(api)) return null;
  const staticItems: DisplayResult[] = domains.flatMap((domain) => menuLinks(domain.menus).map((menu) => ({
    id: domain.id + ':' + menu.key, label: menu.label, path: menu.path, detail: domain.shortName, icon: 'folder' as const,
  })));
  const allResults = query
    ? [...staticItems, ...quick].filter(({ label, detail }) =>
      (label + ' ' + (detail ?? '')).toLocaleLowerCase().includes(query))
      .concat(remote?.query === query ? remote.results : EMPTY_RESULTS)
    : quick;
  const settingsPaths = domains.flatMap(domain => domain.settings?.map(item => item.path) ?? []);
  const results = [...new Map(allResults.filter(item => item.action ||
    !settingsPaths.some(path => item.path === path || pathWithin(item.path, path)))
    .filter(item => isPriceFreeSearchResult(item, { roles: actor?.roles }))
    .map((entry) => [entry.action ?? entry.path, entry])).values()].slice(0, 16);
  function choose(entry: DisplayResult) {
    if (entry.action) change(entry.action);
    else go(entry.path);
  }

  return <CommandDialog open title={words.search} onOpenChange={open => { if (!open) close(); }}>
    <Command label={words.search} loop shouldFilter={false} onKeyDown={event => {
      // Keep Enter in the IME and on the explicit close button out of cmdk.
      if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        if (!event.nativeEvent.isComposing) close();
      }
    }}>
    <div className="sw-command-field">
      <Icon name="search" size={21} />
      <CommandInput aria-label={words.search} value={input} onValueChange={setInput}
        maxLength={100} placeholder={words.placeholder} />
      <button type="button" className="sw-key sw-escape" aria-label={words.close} onClick={close}>Esc</button>
    </div>
    <div className="sw-command-body">
      <h2>{query ? words.result : words.start}</h2>
      <CommandList label={words.result}>
        {results.map(entry =>
          <WorkbenchSearchResultCard key={entry.action ?? entry.path} value={entry.action ?? entry.path}
            label={entry.label} detail={entry.detail} onSelect={() => choose(entry)}
            icon={<Icon name={entry.icon ?? 'search'} />} />)}
      </CommandList>
      {query && remote?.query === query && remote.failed && <p role="status">{words.searchFailed}</p>}
      {query && !results.length && !(remote?.query === query && remote.failed) &&
        <p role="status">{remote?.query === query ? words.noResults : words.loading}</p>}
    </div>
    <footer className="sw-command-footer"><span><kbd>↑</kbd><kbd>↓</kbd> {words.move}</span>
      <span><kbd>↵</kbd> {words.open}</span><span className="sw-command-shortcut">{shortcut}</span></footer>
    </Command>
  </CommandDialog>;
}

function Inbox({ pending, domains, close, words }: {
  pending: ShellPendingSummary; domains: WorkbenchDomain[]; close: () => void; words: ShellWords;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [selectedDomain, setSelectedDomain] = useState<string>('all');
  const domainBuckets = useMemo(() => {
    const buckets: Array<{ id: string; label: string; count: number; items: ShellPendingSummary['items'] }> = [];
    for (const domain of domains) {
      const items = pending.items.filter(item => pathWithin(item.path, domain.basePath));
      if (!items.length) continue;
      const count = items.reduce((sum, item) => sum + item.count, 0);
      buckets.push({ id: domain.id, label: domain.shortName, count, items });
    }
    return buckets;
  }, [domains, pending.items]);
  const activeFilter = selectedDomain === 'all' || domainBuckets.some(bucket => bucket.id === selectedDomain)
    ? selectedDomain : 'all';
  const visibleItems = activeFilter === 'all'
    ? pending.items
    : domainBuckets.find(bucket => bucket.id === activeFilter)?.items ?? pending.items;
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent title={words.inbox} onOpenAutoFocus={event => {
      const first = list.current?.querySelector('a');
      if (first) { event.preventDefault(); first.focus(); }
    }} onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const links = Array.from(list.current?.querySelectorAll('a') ?? []);
      if (!links.length) return;
      event.preventDefault();
      const index = links.findIndex(link => link === document.activeElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const start = index < 0 && step < 0 ? 0 : index;
      links[(start + step + links.length) % links.length]?.focus();
    }}>
    <SheetHeader className="sw-drawer-title">
      <h2>{words.inbox}</h2>
      <Button variant="ghost" size="icon-sm" className="sw-icon-button" aria-label={words.close} onClick={close}>
        <Icon name="close" />
      </Button>
    </SheetHeader>
    {domainBuckets.length > 0 && <div className="sw-inbox-filters" role="group" aria-label={words.filterByWorkbench}>
      <Button
        variant={activeFilter === 'all' ? 'default' : 'outline'}
        className="sw-inbox-pill"
        aria-pressed={activeFilter === 'all'}
        data-filter-domain="all"
        onClick={() => setSelectedDomain('all')}
      >
        <span>{words.all}</span>
        <Badge variant={activeFilter === 'all' ? 'secondary' : 'outline'} className="sw-inbox-pill-count">
          {pending.count}
        </Badge>
      </Button>
      {domainBuckets.map(bucket => <Button
        key={bucket.id}
        variant={activeFilter === bucket.id ? 'default' : 'outline'}
        className="sw-inbox-pill"
        aria-pressed={activeFilter === bucket.id}
        data-filter-domain={bucket.id}
        onClick={() => setSelectedDomain(bucket.id)}
      >
        <span>{bucket.label}</span>
        <Badge variant={activeFilter === bucket.id ? 'secondary' : 'outline'} className="sw-inbox-pill-count">
          {bucket.count}
        </Badge>
      </Button>)}
    </div>}
    {visibleItems.length ? <ul ref={list} className="sw-pending-list">{visibleItems.map((item) =>
      <li key={item.id}><WorkbenchPendingCard {...item} /></li>)}
    </ul> : <WorkbenchEmpty message={pending.count || words.noPending} />}
    </SheetContent>
  </Sheet>;
}

function useVerifiedDisplayName(viewerKey?: string): string {
  const profile = useCurrentUserContext();
  const user = profile?.data?.data;
  const name = !profile?.loading && !profile?.error && viewerKey && user?.id != null &&
    String(user.id) === viewerKey && typeof user.nickname === 'string' && user.nickname.trim();
  return name || '';
}

type Setting = NonNullable<WorkbenchDomain['settings']>[number];

const settingIcons = new Map<string, LucideIcon>([
  ['home', House], ['settings', Settings], ['key', KeyRound], ['map', MapIcon], ['feedback', MessageSquarePlus], ['shield', ShieldCheck],
  ['users', Users], ['bell', Bell], ['refresh', RefreshCw], ['sliders', SlidersHorizontal],
  ['file-text', FileText], ['lock', Lock],
]);
const themeIcons = { system: Monitor, light: Sun, dark: Moon } as const;

function isLegacyMcpSetting(item: Setting): boolean {
  return item.key === 'mcp'
    || item.key === 'mcp-access'
    || item.key === 'mcp-credentials'
    || /(?:^|\/)mcp(?:[-/]|[/?#]|$)/i.test(item.path);
}

function isLegacyBlueprintSetting(item: Setting): boolean {
  return item.key === 'overview'
    || item.key === 'blueprint'
    || item.key === 'system-blueprint'
    || item.label === '系统蓝图'
    || /^\/[^/]+\/(?:overview|blueprint)(?:[/?#]|$)/i.test(item.path);
}

function isSupersededByAdminCenter(item: Setting, isAdmin: boolean): boolean {
  return isAdmin && item.scope === 'system' && item.key === 'audit';
}

function menuSections(domains: WorkbenchDomain[], current?: WorkbenchDomain, isAdmin = false) {
  // Only bootstrap settings have passed the server's visibility checks.
  const local = current?.settings ?? [];
  const consolidated = new Set(local.flatMap(item => item.consolidatesSystemKeys ?? []));
  const system = domains.flatMap(domain => domain.settings?.filter(item =>
    item.scope === 'system' && !consolidated.has(item.key)) ?? []);
  const hasDomainBlueprint = Boolean(current?.systemBlueprint?.route);
  const sections: Record<'tools' | 'admin', Setting[]> = { tools: [], admin: [] };
  for (const item of [...local.filter(item => item.scope !== 'system'), ...system]) {
    if (isLegacyMcpSetting(item) || isSupersededByAdminCenter(item, isAdmin)) continue;
    if (hasDomainBlueprint && isLegacyBlueprintSetting(item)) continue;
    const section = item.section ?? (item.scope === 'system' ? 'admin' : 'tools');
    sections[section].push(item);
  }
  return sections;
}

function SettingLabel({ label, icon, scope, section }: Pick<Setting, 'label' | 'icon' | 'scope' | 'section'>) {
  const Glyph = settingIcons.get(icon ?? '') ??
    (section === 'admin' || scope === 'system' ? ShieldCheck : SlidersHorizontal);
  return <>
    <Glyph size={15} strokeWidth={1.75} className="sw-user-menu-link-icon" aria-hidden />
    <span className="flex-1 truncate">{label}</span>
  </>;
}

function PreferencesDialog({ domains, defaultHome, busy, error, save, close, trigger, words }: {
  domains: WorkbenchDomain[]; defaultHome: string | null; busy: boolean; error: boolean;
  save: (changes: Partial<ShellPreferences>) => void; close: () => void;
  trigger: React.RefObject<HTMLButtonElement>; words: ShellWords;
}) {
  const group = React.useId();
  const selected = domains.find(domain => domain.basePath === defaultHome)?.basePath ?? '';
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="sw-preferences" showCloseButton={false} aria-describedby={undefined}
      onOpenAutoFocus={event => {
        const checked = (event.target as HTMLElement).querySelector<HTMLInputElement>('input:checked:enabled');
        if (checked) { event.preventDefault(); checked.focus(); }
      }}
      onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <DialogHeader><DialogTitle>{words.preferences}</DialogTitle></DialogHeader>
      <fieldset disabled={busy}>
        <legend>{words.defaultHomeHint}</legend>
        {[{ basePath: '', shortName: words.roleDefault }, ...domains].map(({ basePath, shortName }) =>
          <label key={basePath}>
            <input type="radio" name={group} value={basePath} checked={selected === basePath}
              onChange={() => save({ defaultHome: basePath || null })} />
            <span>{shortName}</span>
          </label>)}
      </fieldset>
      {error && <p role="alert">{words.saveFailed}</p>}
      <DialogClose className="sw-modal-close" aria-label={words.close}><X size={16} aria-hidden /></DialogClose>
    </DialogContent>
  </Dialog>;
}

function SidebarUserMenuBody({
  domains, current, preferences, api, displayName, avatar, busy, isAdmin, galleryOnly, save, close, openPreferences, openMcp, openFeedback, openAdminCenter, words,
}: {
  domains: WorkbenchDomain[]; current?: WorkbenchDomain; preferences: ShellPreferences; api: ShellApi;
  displayName: string; avatar: React.ReactNode; busy: boolean; isAdmin: boolean; galleryOnly: boolean;
  openPreferences: () => void; openMcp: () => void; openFeedback: () => void; openAdminCenter: () => void;
  save: (changes: Partial<ShellPreferences>) => void; close: () => void; words: ShellWords;
}) {
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirm) cancelButton.current?.focus();
  }, [confirm]);
  if (!useLiveFrame(api)) return null;
  const { tools, admin } = menuSections(domains, current, isAdmin);
  const hasLegacyBlueprint = tools.some(isLegacyBlueprintSetting) || admin.some(isLegacyBlueprintSetting);
  const builtinBlueprintRoute = current?.systemBlueprint?.route ?? (hasLegacyBlueprint ? undefined : '/blueprint');
  const hasGovernance = Boolean(builtinBlueprintRoute || tools.length > 0 || isAdmin || admin.length > 0);
  const roleLabel = isAdmin || admin.length ? words.admin : words.member;
  const domainLabel = current?.displayTitle ?? current?.shortName;
  const subtitle = domainLabel ? `${domainLabel} · ${roleLabel}` : roleLabel;
  const link = ({ key, path, ...item }: Setting) =>
    <a key={`${key}:${path}`} href={path} className="sw-user-menu-link" data-slot="settings-list-item" data-testid="sw-user-menu-item" onClick={close}>
      <SettingLabel {...item} />
    </a>;
  return <>
    <div className="sw-user-menu-header">
      {avatar}
      <div className="sw-user-menu-identity">
        <strong className="sw-user-menu-name truncate">{displayName}</strong>
        <span className="truncate">{subtitle}</span>
      </div>
    </div>
    <div role="separator" className="sw-user-menu-sep" />
    {!galleryOnly && <>
      <div data-slot="settings-group" data-section="personal" role="group" aria-label={words.personalTools}>
        <button type="button" className="sw-user-menu-link" data-slot="settings-list-item" data-testid="sw-user-menu-item"
          aria-haspopup="dialog" onClick={openPreferences}>
          <SettingLabel icon="home" label={words.preferences} />
        </button>
        <button type="button" className="sw-user-menu-link" data-slot="settings-list-item" data-testid="sw-user-menu-item"
          aria-haspopup="dialog" onClick={openMcp}>
          <SettingLabel icon="key" label={words.mcpAccess} />
        </button>
        <button type="button" className="sw-user-menu-link" data-slot="settings-list-item" data-testid="sw-user-menu-item"
          aria-haspopup="dialog" onClick={openFeedback}>
          <SettingLabel icon="feedback" label={words.feedback} />
        </button>
      </div>
      {hasGovernance && <>
        <div role="separator" className="sw-user-menu-sep" />
        <div data-slot="settings-group" data-section="governance" role="group" aria-label={words.workbenchGovernance}>
          {builtinBlueprintRoute && <a href={builtinBlueprintRoute} className="sw-user-menu-link" data-slot="settings-list-item" data-testid="sw-user-menu-item" onClick={close}>
            <SettingLabel icon="map" label={words.systemBlueprint} />
          </a>}
          {tools.map(link)}
          {isAdmin && <button type="button" className="sw-user-menu-link" data-slot="settings-list-item" data-testid="sw-user-menu-item"
            aria-haspopup="dialog" onClick={openAdminCenter}>
            <SettingLabel icon="shield" label={words.adminCenter} section="admin" />
          </button>}
          {admin.map(link)}
        </div>
      </>}
      <div role="separator" className="sw-user-menu-sep" />
      <div className="sw-user-menu-appearance">
        <SunMoon size={15} strokeWidth={1.75} aria-hidden />
        <span className="flex-1 truncate">{words.appearance}</span>
        <div role="tablist" aria-label={words.appearance}>
          {(['system', 'light', 'dark'] as const).map(theme => {
            const Glyph = themeIcons[theme];
            return <button key={theme} type="button" role="tab" data-value={theme} disabled={busy}
              aria-selected={preferences.theme === theme} aria-label={words[theme]} title={words[theme]}
              onClick={() => save({ theme })}>
              <Glyph size={15} strokeWidth={1.75} aria-hidden />
            </button>;
          })}
        </div>
      </div>
      <div role="separator" className="sw-user-menu-sep" />
    </>}
    {confirm ? <div className="sw-confirm">
      <p>{words.confirm}</p>
      <div>
        <button ref={cancelButton} type="button" disabled={sending} onClick={() => setConfirm(false)}>{words.cancel}</button>
        <button type="button" className="sw-confirm-danger" disabled={sending} onClick={async () => {
          setSending(true);
          setError(false);
          try { await api.signOut(); } catch { setError(true); setSending(false); }
        }}>{words.logout}</button>
      </div>
      {error && <p role="alert">{words.signOutFailed}</p>}
    </div> : <button type="button" className="sw-signout" data-testid="sw-user-menu-item" onClick={() => setConfirm(true)}>
      <LogOut size={15} strokeWidth={1.75} aria-hidden />{words.logout}
    </button>}
  </>;
}

function SidebarUserMenu({
  domains, current, preferences, api, viewerKey, busy, isAdmin, galleryOnly, save, open, onOpenChange, trigger, openPreferences, openMcp, openFeedback, openAdminCenter, words,
}: {
  domains: WorkbenchDomain[]; current?: WorkbenchDomain; preferences: ShellPreferences; api: ShellApi;
  viewerKey?: string; busy: boolean; isAdmin: boolean; galleryOnly: boolean; save: (changes: Partial<ShellPreferences>) => void;
  open: boolean; onOpenChange: (open: boolean) => void; words: ShellWords;
  trigger: React.RefObject<HTMLButtonElement>; openPreferences: () => void; openMcp: () => void; openFeedback: () => void; openAdminCenter: () => void;
}) {
  const openingDialog = useRef(false);
  const openViaPointer = useRef(false);
  const popoverContent = useRef<HTMLDivElement>(null);
  const verifiedName = useVerifiedDisplayName(viewerKey);
  const displayName = verifiedName || words.profile;
  const initial = verifiedName ? Array.from(verifiedName)[0]?.toUpperCase() : '';
  const avatar = <span className="sw-nav-user-avatar" aria-hidden="true">
    {initial || <Icon name="user" size={14} />}
  </span>;
  return <div className="sw-user-anchor">
    <Popover open={open} onOpenChange={next => { if (!next) openViaPointer.current = false; onOpenChange(next); }}>
      <PopoverTrigger asChild>
        <button ref={trigger} type="button" className="sw-nav-user" data-testid="sw-user-menu-trigger" aria-label={displayName} aria-haspopup="dialog" title={displayName}
          onPointerDown={() => { openViaPointer.current = true; }}
          onKeyDown={() => { openViaPointer.current = false; }}>
          {avatar}
          <span className="sw-nav-user-name">{displayName}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent ref={popoverContent} tabIndex={-1} side="top" align="start" sideOffset={6} collisionPadding={12} aria-label={words.profile} className="sw-user-menu" data-testid="sw-user-menu-popover"
        onOpenAutoFocus={event => {
          if (openViaPointer.current) {
            event.preventDefault();
            openViaPointer.current = false;
            popoverContent.current?.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={event => {
          if (openingDialog.current) event.preventDefault();
          openingDialog.current = false;
        }}>
        <SidebarUserMenuBody domains={domains} current={current} preferences={preferences} api={api}
          isAdmin={isAdmin} galleryOnly={galleryOnly}
          openPreferences={() => { openingDialog.current = true; openPreferences(); }}
          openMcp={() => { openingDialog.current = true; openMcp(); }}
          openFeedback={() => { openingDialog.current = true; openFeedback(); }}
          openAdminCenter={() => { openingDialog.current = true; openAdminCenter(); }}
          displayName={displayName} avatar={avatar} busy={busy} save={save} close={() => onOpenChange(false)} words={words} />
      </PopoverContent>
    </Popover>
  </div>;
}

function InsetSidebarNav({ location, domain, prefetch }: { location: string; domain: WorkbenchDomain; prefetch: Prefetch }) {
  const { open, isMobile, openMobile, setOpen } = useSidebar();
  const label = domain.displayTitle ?? domain.shortName;
  useBrowserEffect(() => {
    if (typeof document === 'undefined') return;
    const navs = document.querySelectorAll<HTMLElement>('nav.sw-sidebar-nav');
    for (const nav of navs) {
      if (nav.getAttribute('aria-label') !== label) continue;
      nav.setAttribute('data-testid', 'sw-sidebar-nav');
      const list = nav.querySelector<HTMLElement>('[data-slot="sidebar-menu"]');
      const items = list ? Array.from(list.children).filter((node): node is HTMLElement =>
        node instanceof HTMLElement && node.getAttribute('data-slot') === 'sidebar-menu-item') : [];
      items.forEach((el, index) => {
        const menu = domain.menus[index];
        if (!menu) return;
        el.setAttribute('data-testid', 'sw-sidebar-group');
        el.setAttribute('data-group-key', menu.key);
      });
    }
  }, [domain.id, domain.menus, label, open, isMobile, openMobile, location]);
  return <WorkbenchSidebarNav key={domain.id} items={domain.menus} location={location} onPrefetch={prefetch}
    label={label} collapsed={!open && !isMobile} onExpand={() => setOpen(true)} />;
}

// The provider replaces both legacy entry routes before mounting business content.
export function WorkbenchHome() { return null; }

export type WorkbenchShellProps = React.PropsWithChildren<{
  session: ShellBootstrap; api: ShellApi; location: string; navigate?(path: string): void; verified?: boolean;
  brandName?: string; brandShortName?: string; brandLogoUrl?: string; locale?: string;
}>;
type ShellProps = WorkbenchShellProps;

export function WorkbenchShell(props: ShellProps) {
  const [open, setOpen] = useState(() => readStorage('sw.shell.sidebar.collapsed') !== 'true');
  return <SidebarProvider open={open} onOpenChange={setOpen}><ShellFrame {...props} /></SidebarProvider>;
}

function ShellFrame({ session, api, location, navigate, verified = true, brandName, brandShortName, brandLogoUrl, locale, children }: ShellProps) {
  const chinese = isChineseLocale(locale);
  const words = useMemo(() => shellWords(chinese), [chinese]);
  const trimmedBrandName = typeof brandName === 'string' && brandName.trim() ? brandName.trim() : undefined;
  const trimmedBrandShortName = typeof brandShortName === 'string' && brandShortName.trim() ? brandShortName.trim() : undefined;
  const safeBrandLogoUrl = useMemo(() => sanitizeBrandLogoUrl(brandLogoUrl), [brandLogoUrl]);
  const { open, isMobile, openMobile, setOpenMobile } = useSidebar();
  const collapsed = !open;
  const userButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  useEffect(listenForFeedbackErrors, [session.viewerKey]);
  const [panel, setPanel] = useState<Overlay | null>(null);
  const [preferences, setPreferences] = useState(session.preferences);
  const [preview, setPreview] = useState<ShellPreferences['theme']>();
  const previousPreferences = useRef(session.preferences);
  const systemDark = useMedia('(prefers-color-scheme: dark)');
  const theme = preview ?? preferences.theme;
  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const registrations = useSyncExternalStore(workbenchRegistry.subscribe, workbenchRegistry.getSnapshot,
    workbenchRegistry.getSnapshot);
  const galleryOnly = isDesignOnlyViewer(session.roles);
  const domains = useMemo(() => galleryOnly ? designSystemDomains(session.domains)
    : session.domains.filter(domain => isBusinessDomain(domain) &&
      (domain.id !== DESIGN_SYSTEM_DOMAIN_ID || designAccessRole(session.roles ?? []))),
  [galleryOnly, session.domains, session.roles]);
  const prefetch = usePrefetch(domains, registrations, api);
  const matched = isDesignSystemPath(location)
    ? domains.find(domain => domain.id === DESIGN_SYSTEM_DOMAIN_ID)
    : domains.find(domain => pathWithin(location, domain.basePath));
  const scope = matched ? undefined : workbenchScope(location, registrations);
  const denied = galleryOnly ? !matched : !!scope && scope !== 'my';
  const home = denied && shellPath.safeParse(session.defaultLandingPath).success
    ? domains.find(domain => pathWithin(session.defaultLandingPath, domain.basePath)) : undefined;
  const current = matched ?? (denied ? home ?? domains[0] : undefined);
  useBrowserEffect(() => {
    if (api.current?.() !== false && current && typeof document !== 'undefined' && window.location) {
      return maintainWorkbenchTitle(current, trimmedBrandName, chinese, trimmedBrandShortName);
    }
  }, [current, trimmedBrandName, trimmedBrandShortName, chinese, location, api]);
  const shortcut = typeof navigator !== 'undefined' && /Mac|iPad|iPhone/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  useEffect(() => {
    if (galleryOnly) return;
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (document.activeElement === document.body) searchButton.current?.focus();
        setPanel(previous => previous === 'feedback' ? previous : previous === 'search' ? null : 'search');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [galleryOnly]);
  useEffect(() => {
    if (previousPreferences.current !== session.preferences) {
      previousPreferences.current = session.preferences;
      setPreferences(session.preferences);
    }
  }, [session.preferences]);
  useBrowserEffect(() => {
    const root = document.documentElement;
    if (!root || api.current?.() === false) return;
    const previous = root.getAttribute('data-theme');
    const dark = root.classList.contains('dark');
    root.setAttribute('data-theme', resolvedTheme);
    root.classList.toggle('dark', resolvedTheme === 'dark');
    const restoreTheme = resolvedTheme === 'dark' ? suspendRuntimeTheme(document) : undefined;
    return () => {
      restoreTheme?.();
      if (previous === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previous);
      root.classList.toggle('dark', dark);
    };
  }, [resolvedTheme, api]);
  useEffect(() => {
    if (api.current?.() === false) return;
    writeStorage('sw.shell.sidebar.collapsed', String(collapsed));
    window.dispatchEvent?.(new CustomEvent('sw:sidebar-collapse', { detail: { collapsed } }));
  }, [collapsed, api]);
  const actor = useMemo<ShellAdapterActor | undefined>(() => {
    if (!session.viewerKey && !session.roles?.length) return undefined;
    return {
      ...(session.viewerKey ? { userId: session.viewerKey } : {}),
      ...(session.roles?.length ? { roles: session.roles } : {}),
    };
  }, [session.viewerKey, session.roles]);
  const pending = usePending(domains, session.pending, registrations, location, api, verified && !galleryOnly, actor);
  const close = React.useCallback(() => setPanel(null), []);
  const toggle = (section: Overlay) => setPanel(previous => previous === section ? null : section);
  const saving = useRef<AbortController>();
  useBrowserEffect(() => {
    close();
    setOpenMobile(false);
    setBusy(false);
    setPreview(undefined);
    setError(false);
    return () => {
      saving.current?.abort();
      saving.current = undefined;
    };
  }, [location, close, setOpenMobile]);
  useEffect(() => {
    if (!openMobile) setPanel(previous => (previous === 'switcher' || previous === 'profile') ? null : previous);
  }, [openMobile]);
  useEffect(() => {
    if (isMobile && panel === 'switcher') setOpenMobile(true);
  }, [isMobile, panel, setOpenMobile]);
  async function save(changes: Partial<ShellPreferences>) {
    if (saving.current || api.current?.() === false) return;
    const request = saving.current = new AbortController();
    setBusy(true);
    setError(false);
    setPreview(changes.theme);
    try {
      const next = await api.save(changes, request.signal);
      if (!request.signal.aborted && api.current?.() !== false) setPreferences(next);
    } catch (error) {
      if (!isRequestCancellation(error) && !request.signal.aborted && api.current?.() !== false) setError(true);
    } finally {
      if (!request.signal.aborted && api.current?.() !== false) { saving.current = undefined; setPreview(undefined); setBusy(false); }
    }
  }
  function allowed(path: string) {
    if (isDesignSystemPath(path)) return shellPath.safeParse(path).success && domains.some(domain => domain.id === DESIGN_SYSTEM_DOMAIN_ID);
    if (galleryOnly) return false;
    return shellPath.safeParse(path).success &&
      (domains.some(domain => pathWithin(path, domain.basePath)) || pathWithin(path, '/blueprint'));
  }
  function go(path: string) {
    if (!allowed(path) || api.current?.() === false) return;
    close();
    setOpenMobile(false);
    navigate?.(path);
  }
  function follow(event: React.MouseEvent) {
    if (!navigate || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download') ||
      (link.target && link.target !== '_self') || link.origin !== window.location.origin ||
      link.getAttribute('href')?.startsWith('#')) return;
    if (link.href.includes('#') && link.pathname === window.location.pathname &&
      link.search === window.location.search) return;
    const path = link.pathname + link.search + link.hash;
    if (!allowed(path)) return;
    event.preventDefault();
    go(path);
  }

  if (!useLiveFrame(api) || (!current && !denied)) return null;
  if (!current) return <div className="sw-bootstrap" role="alert">
    <style>{styles}</style><h1>{words.denied}</h1><p>{words.deniedDetail}</p>
  </div>;
  const returnPath = home ? session.defaultLandingPath : current.basePath;
  const currentTitle = current?.displayTitle ?? current?.shortName ?? '';
  const switcherLabel = trimmedBrandShortName && currentTitle
    ? `${trimmedBrandShortName} · ${currentTitle}`
    : currentTitle;
  const searchLabel = trimmedBrandShortName
    ? (chinese ? `搜索 ${trimmedBrandShortName}` : `Search ${trimmedBrandShortName}`)
    : words.search;
  const switcher = <div className="sw-switcher-anchor">
    <DropdownMenu open={panel === 'switcher'} onOpenChange={open => setPanel(open ? 'switcher' : null)}>
      <DropdownMenuTrigger asChild>
        <button type="button"
          className="sw-team-switcher group/switcher flex h-12 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] leading-[18px] transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
          aria-label={switcherLabel}
          title={switcherLabel}>
          {safeBrandLogoUrl ? (
            <img
              src={safeBrandLogoUrl}
              alt=""
              aria-hidden="true"
              width={28}
              height={28}
              className="sw-team-mark shrink-0 rounded-[7px] object-contain"
              data-sw-domain="master"
              data-sw-icon="master"
            />
          ) : (
            <svg
              className="sw-team-mark shrink-0 text-sidebar-primary"
              aria-hidden="true"
              width="28"
              height="28"
              viewBox="0 0 28 28"
              data-sw-domain="master"
              data-sw-icon="master"
            >
              <rect width="28" height="28" rx="7" fill="currentColor" />
              <svg
                x="4"
                y="4"
                width="20"
                height="20"
                viewBox="0 0 32 32"
                fill="none"
                data-sw-domain-icon="master"
                style={{
                  color: resolvedTheme === 'dark'
                    ? 'var(--sw-domain-dark-solid-fg, white)'
                    : 'var(--sw-domain-solid-fg, var(--sidebar-primary-foreground))',
                }}
              >
                <DomainIconShapes domain="master" />
              </svg>
            </svg>
          )}
          <span className="sw-team-title flex-1 min-w-0 text-[13px] leading-[18px] font-semibold">
            {trimmedBrandShortName && currentTitle ? (
              <>
                <span className="sw-team-brand truncate">{trimmedBrandShortName}</span>
                <span className="sw-team-current truncate">{currentTitle}</span>
              </>
            ) : (
              <span className="truncate">{currentTitle}</span>
            )}
          </span>
          <ChevronDown size={12} strokeWidth={1.75} className="sw-team-chevron ml-auto shrink-0 text-muted-foreground opacity-45 transition-opacity duration-150 group-hover/switcher:opacity-90 group-focus-visible/switcher:opacity-90 group-data-[state=open]/switcher:opacity-90" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} id="sw-workbench-switcher"
        aria-label={words.workspace} className="sw-switcher w-64 min-w-56">
        <TeamSwitcherMenu domains={domains} current={current} prefetch={prefetch} words={words} brandName={trimmedBrandName} />
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
  const isAdmin = !galleryOnly && (session.roles ?? []).some(role => role === 'root' || role === 'admin');
  const userFooter = <SidebarUserMenu
    domains={domains}
    current={current}
    preferences={{ ...preferences, theme }}
    api={api}
    viewerKey={verified ? session.viewerKey : undefined}
    busy={busy || !verified}
    isAdmin={isAdmin}
    galleryOnly={galleryOnly}
    save={save}
    trigger={userButton}
    openPreferences={() => { setError(false); setPanel('preferences'); }}
    openMcp={() => { setError(false); setPanel('mcp'); }}
    openFeedback={() => { setError(false); setPanel('feedback'); }}
    openAdminCenter={() => { setError(false); setPanel('admin'); }}
    open={panel === 'profile'}
    onOpenChange={open => setPanel(open ? 'profile' : null)}
    words={words}
  />;
  return <div className="sw-shell-root sw-shell-inset"
    data-theme={resolvedTheme} data-sw-domain={current?.id} onClick={follow}>
    <style>{styles}</style>
    <Sidebar label={words.workspace} slotId="sw-inset-sidebar-slot"
      navigation={<InsetSidebarNav location={location} domain={current} prefetch={prefetch} />}
      footer={userFooter}>
      {switcher}
    </Sidebar>
    <SidebarInset>
      <header className="sw-inset-header">
        <SidebarTrigger className="sw-icon-button sw-sidebar-toggle" expand={words.expand}
          collapse={words.collapse} aria-controls="sw-inset-sidebar-slot" />
        {!galleryOnly && <>
          <button type="button" ref={searchButton} className="sw-search-trigger" onClick={() => setPanel('search')} aria-label={searchLabel}
            aria-keyshortcuts="Control+K Meta+K">
            <Icon name="search" /><span>{searchLabel}</span><kbd className="sw-key">{shortcut}</kbd>
          </button>
          <div className="sw-account">
            <button type="button" className="sw-inbox-trigger" aria-label={words.inbox + (pending.count ? ' (' + pending.count + ')' : '')}
              aria-haspopup="dialog" onClick={() => toggle('inbox')}><Icon name="inbox" /><span>{words.pending}</span>
              {!!pending.count && <span className="sw-badge">{pending.count > 99 ? '99+' : pending.count}</span>}
            </button>
          </div>
        </>}
      </header>
      <main className="sw-content" data-testid="sw-main-content">
        <React.Suspense fallback={<div className="sw-transition" role="status" aria-busy="true" />}>
          {denied ? <section className="sw-access-denied" role="alert">
            <h1>{words.denied}</h1>
            <p>{words.deniedDetail}</p>
            <Button onClick={() => go(returnPath)}>{words.returnHome}</Button>
          </section> : children}
        </React.Suspense>
      </main>
    </SidebarInset>
    {!galleryOnly && <>
      {panel === 'preferences' && <PreferencesDialog domains={domains} defaultHome={preferences.defaultHome}
        busy={busy || !verified} error={error} save={save} close={close} trigger={userButton} words={words} />}
      {panel === 'mcp' && <McpAccessDialog icon={<KeyRound size={18} strokeWidth={1.75} aria-hidden />} api={api} domains={domains} roles={session.roles}
        chinese={chinese} close={close} trigger={userButton} />}
      {panel === 'feedback' && <FeedbackDialog collectFeedbackContext={collectFeedbackContext} key={session.viewerKey} currentDomain={current} theme={resolvedTheme}
        chinese={chinese} close={close} trigger={userButton} />}
      {panel === 'admin' && isAdmin && <AdminCenterDialog api={api} domains={domains} roles={session.roles}
        chinese={chinese} close={close} trigger={userButton} />}
      {error && panel !== 'preferences' && <div className="sw-toast" role="alert">{words.saveFailed}</div>}
      {panel === 'search' && <SearchDialog domains={domains} registrations={registrations} api={api} actor={actor}
        close={close} change={setPanel} shortcut={shortcut} go={go} words={words} />}
      {panel === 'inbox' && <Inbox pending={pending} domains={domains} close={close} words={words} />}
    </>}
  </div>;
}

function usePending(
  domains: WorkbenchDomain[], initial: ShellPendingSummary, registrations: readonly WorkbenchRegistration[],
  location: string, api: ShellApi, verified: boolean, actor?: ShellAdapterActor,
) {
  const key = verified && actor?.userId && api.pending
    ? pendingScopeKey(actor.userId, actor.roles ?? [], domains) : undefined;
  const [serverPending, setServerPending] = useState<{ key: string; summary: ShellPendingSummary }>();
  const last = useRef<{ controller: AbortController; expires: number }>();
  // Navigation can trigger a refresh, but must not cancel a read for the same viewer.
  useEffect(() => {
    setServerPending(undefined);
    return () => {
      last.current?.controller.abort();
      last.current = undefined;
    };
  }, [key, api.pending]);
  useEffect(() => {
    if (!key || !api.pending || api.current?.() === false) return;
    if (last.current && last.current.expires > Date.now()) return;
    last.current?.controller.abort();
    const controller = new AbortController();
    last.current = { controller, expires: Date.now() + PENDING_TTL_MS };
    const refresh = async () => {
      try {
        const summary = pendingAggregateSchema.parse(await api.pending!(controller.signal));
        if (!controller.signal.aborted && api.current?.() !== false) setServerPending({ key, summary });
      } catch {
        // Keep bootstrap and local adapter results available on older hosts or failed reads.
      }
    };
    void refresh();
  }, [key, api, location]);
  const pending = serverPending && serverPending.key === key ? serverPending.summary : initial;
  const [local, setLocal] = useState<ShellPendingSummary[]>([]);
  useBrowserEffect(() => {
    if (isDesignOnlyViewer(actor?.roles) || api.current?.() === false) return;
    let live = true;
    setLocal([]);
    const refresh = async () => {
      const adapters = registrations.filter((entry) => entry.pendingCountAdapter &&
        domains.some((domain) => domain.id === entry.id && domain.basePath === entry.basePath));
      const results = await Promise.allSettled(adapters.map(async (domain) => {
        if (api.current?.() === false) return { count: 0, items: [] };
        const valid = () =>
          live && workbenchRegistry.getSnapshot().includes(domain) && (api.canInvoke ?? api.current)?.() !== false;
        const summary = await (actor
          ? invokePending(domain, domain.pendingCountAdapter!, valid, actor)
          : invokePending(domain, domain.pendingCountAdapter!, valid));
        const items = summary.items.filter(({ path }) => pathWithin(path, domain.basePath))
          .map((item) => ({ ...item, id: domain.id + ':' + item.id }));
        return { count: items.length === summary.items.length ? summary.count : items.reduce((sum, item) => sum + item.count, 0), items };
      }));
      if (live && api.current?.() !== false) setLocal(results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []));
    };
    void refresh();
    return () => { live = false; };
  }, [registrations, domains, location, api, actor]);
  return useMemo(() => {
    const serverItems = pending.items.filter(({ path }) => shellPath.safeParse(path).success &&
      domains.some(domain => pathWithin(path, domain.basePath)));
    const localItems = local.flatMap(entry => entry.items);
    const deduped = summarizePendingItems([...serverItems, ...localItems], { userId: actor?.userId });
    const serverCountOnly = Math.max(0, pending.count - pending.items.reduce((sum, item) => sum + item.count, 0));
    const localCountOnly = local.reduce((sum, entry) => sum + (entry.items.length === 0 ? entry.count : 0), 0);
    return {
      count: deduped.count + serverCountOnly + localCountOnly,
      items: deduped.items,
    };
  }, [local, domains, pending, actor?.userId]);
}
