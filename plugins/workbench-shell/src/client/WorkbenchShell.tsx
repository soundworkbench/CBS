import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Boxes, Calculator, Check, ChevronRight, ChevronsUpDown, Compass, Cpu, Database, Layers,
  LayoutDashboard, LayoutGrid, Radar, Rocket, ShieldCheck, SlidersHorizontal, Users, type LucideIcon,
} from 'lucide-react';
import {
  cn, isRequestCancellation, SidebarProvider, Sidebar, SidebarInset, SidebarTrigger, useSidebar,
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator,
  Command, CommandDialog, CommandInput, CommandList, Sheet, SheetContent, SheetHeader, SettingsIcon,
  WorkbenchFormCard, WorkbenchTabs, Badge, Label, Select, Button,
  WorkbenchSidebarNav, WorkbenchPendingCard, WorkbenchSearchResultCard, WorkbenchEmpty,
} from '@soundworkbench/workbench-kit';
import { maintainWorkbenchTitle } from './document-title';
import styles from '@workbench-shell/style';
import { readStorage, useMedia, writeStorage } from './shell-state';
import { useCurrentUserContext } from '@nocobase/client';
import { suspendRuntimeTheme } from './runtime-theme';
import { inChinese, isBusinessDomain, workbenchScope } from '../shared/catalog';
import { workbenchRegistry } from '../shared/browser-registry';
import { isPriceFreeSearchResult } from '../shared/search-privacy';
import { menuLinks, invokePrefetch, invokePending, invokeSearch, pathWithin, shellPath, shellSearchResultSchema, type ShellBootstrap, type ShellPendingSummary, type ShellPreferences,
  type ShellSearchResult, type WorkbenchDomain, type WorkbenchRegistration } from '../shared/registration';

function isChineseLocale(locale?: string): boolean {
  return typeof locale === 'string' && locale.trim()
    ? locale.trim().toLowerCase().startsWith('zh')
    : inChinese;
}

export function shellWords(chinese: boolean) {
  return chinese ? {
    workspace: '切换工作台', settings: '设置', systemSettings: '系统设置', search: '全局搜索', placeholder: '搜索菜单、产品型号、物料或实体编号',
    start: '快捷操作', noResults: '未找到匹配结果', searchFailed: '部分搜索结果暂不可用', loading: '正在搜索…', result: '搜索结果',
    pending: '待办', inbox: '待办收件箱', noPending: '暂无待办', all: '全部', filterByWorkbench: '按工作台筛选待办', close: '关闭', profile: '个人信息', defaultHome: '默认首页',
    description: '管理首页、主题和已授权的设置。', roleDefault: '按岗位自动选择', theme: '主题', system: '跟随系统', light: '浅色', dark: '深色',
    logout: '退出登录', confirm: '确定退出当前账号？', cancel: '取消', saveFailed: '保存失败，请重试',
    signOutFailed: '退出失败，请重试', move: '选择', open: '打开', dismiss: '关闭',
    denied: '无权访问该工作台', deniedDetail: '当前账号角色未开放该工作台的访问权限，请切换到已授权的工作台继续操作。',
    returnHome: '返回默认工作台',
    collapse: '折叠侧栏', expand: '展开侧栏',
  } : {
    workspace: 'Switch workbench', settings: 'Settings', systemSettings: 'System settings', search: 'Global search',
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

export interface ShellApi {
  fresh?(): boolean;
  canInvoke?(): boolean;
  current?(): boolean;
  search(query: string, signal: AbortSignal): Promise<ShellSearchResult[]>;
  save(preferences: Partial<ShellPreferences>, signal?: AbortSignal): Promise<ShellPreferences>;
  signOut(): Promise<void>;
}

type Overlay = 'switcher' | 'search' | 'inbox' | 'profile' | 'settings';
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

const domainIcons: Record<string, LucideIcon> = {
  hub: LayoutDashboard,
  insights: Radar,
  planning: Compass,
  rd: Cpu,
  platform: Database,
  isc: Boxes,
  m2c: Rocket,
  itr: ShieldCheck,
  ifs: Calculator,
  hrm: Users,
  capability: Layers,
};

function isPlatformDomain(domain: WorkbenchDomain) {
  return domain.group === 'enabling' || domain.id === 'platform';
}

function TeamSwitcherMenu({ domains, current, prefetch, words }: {
  domains: WorkbenchDomain[]; current?: WorkbenchDomain; prefetch: Prefetch; words: ShellWords;
}) {
  const order = ['hub', 'insights', 'planning', 'rd', 'isc', 'm2c', 'itr', 'ifs', 'hrm', 'capability', 'platform'];
  const rank = (domain: WorkbenchDomain) => {
    const index = order.indexOf(domain.id);
    return index === -1 ? order.length : index;
  };
  const businessDomains = domains.filter((domain) => !isPlatformDomain(domain)).sort((a, b) => rank(a) - rank(b));
  const platformDomains = domains.filter(isPlatformDomain).sort((a, b) => rank(a) - rank(b));

  const renderEntry = (domain: WorkbenchDomain) => {
    const DomainIcon = domainIcons[domain.id] ?? LayoutGrid;
    const isCurrent = current?.id === domain.id;
    return (
      <DropdownMenuItem asChild key={domain.id} className="p-0">
        <a
          className={cn(
            'sw-domain-link flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none',
            isCurrent && 'bg-accent font-medium text-accent-foreground'
          )}
          href={domain.basePath}
          onMouseEnter={() => prefetch(domain.basePath)}
          onFocus={() => prefetch(domain.basePath)}
          aria-current={isCurrent ? 'page' : undefined}
          data-active={isCurrent || undefined}
        >
          <span
            className="sw-domain-icon flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground"
            aria-hidden="true"
          >
            <DomainIcon size={14} strokeWidth={1.75} aria-hidden />
          </span>
          <span className="flex-1 truncate">{domain.shortName || domain.displayTitle}</span>
          {isCurrent && <Check size={14} strokeWidth={2} className="ml-auto shrink-0 text-primary" aria-hidden />}
        </a>
      </DropdownMenuItem>
    );
  };

  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">{words.workspace}</DropdownMenuLabel>
      {businessDomains.map(renderEntry)}
      {businessDomains.length > 0 && platformDomains.length > 0 && <DropdownMenuSeparator />}
      {platformDomains.map(renderEntry)}
    </>
  );
}

function SearchDialog({ domains, registrations, api, close, change, shortcut, go, words }: {
  domains: WorkbenchDomain[]; registrations: readonly WorkbenchRegistration[]; api: ShellApi;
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
          return (await invokeSearch(domain, domain.searchAdapter!, () =>
            !controller.signal.aborted && workbenchRegistry.getSnapshot().includes(domain) &&
            (api.canInvoke ?? api.current)?.() !== false, query))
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
  }, [api, domains, query, registrations]);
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
    !settingsPaths.some(path => item.path === path || pathWithin(item.path, path))).filter(isPriceFreeSearchResult)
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

function Settings({ domains, current, preferences, api, busy, save, close, words }: {
  domains: WorkbenchDomain[]; current?: WorkbenchDomain; preferences: ShellPreferences; api: ShellApi; busy: boolean;
  save: (changes: Partial<ShellPreferences>) => void; close(): void; words: ShellWords;
}) {
  const homeId = React.useId();
  if (!useLiveFrame(api)) return null;
  const system = domains.flatMap(domain => domain.settings?.filter(item => item.scope === 'system') ?? []);
  const local = current?.settings?.filter(item => item.scope !== 'system') ?? [];
  const home = domains.find(domain => domain.basePath === preferences.defaultHome);
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent title={words.settings} className="sw-settings">
      <SheetHeader className="sw-drawer-title sw-settings-header">
        <div className="sw-drawer-heading">
          <h2>{words.settings}</h2>
          <p className="sw-drawer-description">{words.description}</p>
        </div>
        <Button variant="ghost" size="icon-sm" className="sw-icon-button" aria-label={words.close} onClick={close}>
          <Icon name="close" />
        </Button>
      </SheetHeader>
      <div className="sw-settings-body">
        <WorkbenchFormCard>
          <div>
            <Label htmlFor={homeId}>{words.defaultHome}</Label>
            <Select id={homeId} label={words.defaultHome} value={home?.basePath ?? ''} disabled={busy}
              onValueChange={value => save({ defaultHome: value || null })}
              options={[{ value: '', label: words.roleDefault },
                ...domains.map(domain => ({ value: domain.basePath, label: domain.shortName }))]} />
          </div>
          <div>
            <span className="sw-theme-label">{words.theme}</span>
            <WorkbenchTabs<ShellPreferences['theme']> label={words.theme} value={preferences.theme} disabled={busy}
              onChange={theme => save({ theme })} items={[
                { key: 'system', label: words.system }, { key: 'light', label: words.light }, { key: 'dark', label: words.dark },
              ]} />
          </div>
        </WorkbenchFormCard>
        {[{ title: words.systemSettings, items: system, isSystem: true }, { title: current?.shortName, items: local, isSystem: false }].map(
          ({ title, items, isSystem }, index) => items.length > 0 && <section key={index} className="sw-settings-group" data-slot="settings-group">
            <h3 className="sw-settings-group-title">{title}</h3>
            <div className="sw-settings-list-card" data-slot="settings-list-card">
              {items.map(item => <a key={item.path} href={item.path} className="sw-settings-list-item" data-slot="settings-list-item">
                <span className="sw-settings-item-icon" aria-hidden="true">
                  {isSystem
                    ? <ShieldCheck size={16} strokeWidth={1.75} aria-hidden />
                    : <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />}
                </span>
                <span className="sw-settings-item-label">{item.label}</span>
                <ChevronRight size={16} strokeWidth={1.75} className="sw-settings-item-chevron" aria-hidden />
              </a>)}
            </div>
          </section>)}
      </div>
    </SheetContent>
  </Sheet>;
}

function Profile({ api, viewerKey, words }: { api: ShellApi; viewerKey?: string; words: ShellWords }) {
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const profile = useCurrentUserContext();
  const user = profile?.data?.data;
  if (!useLiveFrame(api)) return null;
  const name = !profile?.loading && !profile?.error && viewerKey && user?.id != null &&
    String(user.id) === viewerKey && typeof user.nickname === 'string' && user.nickname.trim();
  return <div className="sw-popup sw-profile" role="region" aria-label={words.profile}>
    <strong>{name || words.profile}</strong>
    {confirm ? <div className="sw-confirm">
      <p>{words.confirm}</p><div><button type="button" disabled={sending} onClick={() => setConfirm(false)}>{words.cancel}</button>
        <button type="button" disabled={sending} onClick={async () => {
          setSending(true);
          setError(false);
          try { await api.signOut(); } catch { setError(true); setSending(false); }
        }}>{words.logout}</button></div>
      {error && <p role="alert">{words.signOutFailed}</p>}
    </div> : <DropdownMenuItem asChild onSelect={event => { event.preventDefault(); setConfirm(true); }}>
      <button type="button" className="sw-signout">{words.logout}</button>
    </DropdownMenuItem>}
  </div>;
}

function InsetSidebarNav({ location, domain, prefetch }: { location: string; domain: WorkbenchDomain; prefetch: Prefetch }) {
  const { open, isMobile, setOpen } = useSidebar();
  return <WorkbenchSidebarNav key={domain.id} items={domain.menus} location={location} onPrefetch={prefetch}
    label={domain.displayTitle ?? domain.shortName} collapsed={!open && !isMobile} onExpand={() => setOpen(true)} />;
}

// The provider replaces both legacy entry routes before mounting business content.
export function WorkbenchHome() { return null; }

export type WorkbenchShellProps = React.PropsWithChildren<{
  session: ShellBootstrap; api: ShellApi; location: string; navigate?(path: string): void; verified?: boolean; brandName?: string; locale?: string;
}>;
type ShellProps = WorkbenchShellProps;

export function WorkbenchShell(props: ShellProps) {
  const [open, setOpen] = useState(() => readStorage('sw.shell.sidebar.collapsed') !== 'true');
  return <SidebarProvider open={open} onOpenChange={setOpen}><ShellFrame {...props} /></SidebarProvider>;
}

function ShellFrame({ session, api, location, navigate, verified = true, brandName, locale, children }: ShellProps) {
  const chinese = isChineseLocale(locale);
  const words = useMemo(() => shellWords(chinese), [chinese]);
  const { open, isMobile, openMobile, setOpenMobile } = useSidebar();
  const collapsed = !open;
  const searchButton = useRef<HTMLButtonElement>(null);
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
  const domains = useMemo(() => session.domains.filter(isBusinessDomain), [session.domains]);
  const prefetch = usePrefetch(domains, registrations, api);
  const matched = domains.find(domain => pathWithin(location, domain.basePath));
  const scope = matched ? undefined : workbenchScope(location, registrations);
  const denied = !!scope && scope !== 'my';
  const home = denied && shellPath.safeParse(session.defaultLandingPath).success
    ? domains.find(domain => pathWithin(session.defaultLandingPath, domain.basePath)) : undefined;
  const current = matched ?? (denied ? home ?? domains[0] : undefined);
  useBrowserEffect(() => {
    if (api.current?.() !== false && current && typeof document !== 'undefined' && window.location) return maintainWorkbenchTitle(current, brandName, chinese);
  }, [current, brandName, chinese, location, api]);
  const shortcut = typeof navigator !== 'undefined' && /Mac|iPad|iPhone/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (document.activeElement === document.body) searchButton.current?.focus();
        setPanel((previous) => previous === 'search' ? null : 'search');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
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
  const pending = usePending(domains, session.pending, registrations, location, api);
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
    if (!openMobile) setPanel(previous => previous === 'switcher' ? null : previous);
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
    return shellPath.safeParse(path).success && domains.some(domain => pathWithin(path, domain.basePath));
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
  const switcher = <div className="sw-switcher-anchor">
    <DropdownMenu open={panel === 'switcher'} onOpenChange={open => setPanel(open ? 'switcher' : null)}>
      <DropdownMenuTrigger asChild>
        <button type="button"
          className="sw-team-switcher flex h-12 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
          aria-label={current?.displayTitle ?? current?.shortName}
          title={current?.displayTitle ?? current?.shortName}>
          <svg className="sw-team-mark shrink-0 text-sidebar-primary" aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
            <rect width="28" height="28" rx="7" fill="currentColor" />
            <path d="M9 11v6m5-10v14m5-10v6" fill="none" stroke="var(--sidebar-primary-foreground)" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span className="sw-team-title flex-1 truncate text-sm font-semibold">{current?.displayTitle ?? current?.shortName}</span>
          <ChevronsUpDown size={16} strokeWidth={1.75} className="sw-team-chevron ml-auto shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} id="sw-workbench-switcher"
        aria-label={words.workspace} className="sw-switcher w-64 min-w-56">
        <TeamSwitcherMenu domains={domains} current={current} prefetch={prefetch} words={words} />
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
  return <div className="sw-shell-root sw-shell-inset"
    data-theme={resolvedTheme} data-sw-domain={current?.id} onClick={follow}>
    <style>{styles}</style>
    <Sidebar label={words.workspace} slotId="sw-inset-sidebar-slot"
      navigation={<InsetSidebarNav location={location} domain={current} prefetch={prefetch} />}>
      {switcher}
    </Sidebar>
    <SidebarInset>
      <header className="sw-inset-header">
        <SidebarTrigger className="sw-icon-button sw-sidebar-toggle" expand={words.expand}
          collapse={words.collapse} aria-controls="sw-inset-sidebar-slot" />
        <button type="button" ref={searchButton} className="sw-search-trigger" onClick={() => setPanel('search')} aria-label={words.search}
          aria-keyshortcuts="Control+K Meta+K">
          <Icon name="search" /><span>{words.search}</span><kbd className="sw-key">{shortcut}</kbd>
        </button>
        <div className="sw-account">
          <button type="button" className="sw-inbox-trigger" aria-label={words.inbox + (pending.count ? ' (' + pending.count + ')' : '')}
            aria-haspopup="dialog" onClick={() => toggle('inbox')}><Icon name="inbox" /><span>{words.pending}</span>
            {!!pending.count && <span className="sw-badge">{pending.count > 99 ? '99+' : pending.count}</span>}
          </button>
          <button type="button" className="sw-icon-button sw-settings-trigger" aria-label={words.settings}
            title={words.settings} aria-haspopup="dialog" onClick={() => toggle('settings')}>
            <SettingsIcon size={18} strokeWidth={1.75} aria-hidden />
          </button>
          <div className="sw-profile-anchor">
            <DropdownMenu open={panel === 'profile'} onOpenChange={open => setPanel(open ? 'profile' : null)}>
              <DropdownMenuTrigger asChild>
                <button type="button" className="sw-avatar" aria-label={words.profile}><Icon name="user" size={16} /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label={words.profile}>
                <Profile api={api} viewerKey={verified ? session.viewerKey : undefined} words={words} />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <main className="sw-content">
        <React.Suspense fallback={<div className="sw-transition" role="status" aria-busy="true" />}>
          {denied ? <section className="sw-access-denied" role="alert">
            <h1>{words.denied}</h1>
            <p>{words.deniedDetail}</p>
            <Button onClick={() => go(returnPath)}>{words.returnHome}</Button>
          </section> : children}
        </React.Suspense>
      </main>
    </SidebarInset>
    {error && <div className="sw-toast" role="alert">{words.saveFailed}</div>}
    {panel === 'search' && <SearchDialog domains={domains} registrations={registrations} api={api}
      close={close} change={setPanel} shortcut={shortcut} go={go} words={words} />}
    {panel === 'settings' && <Settings domains={domains} current={current} api={api} busy={busy || !verified}
      preferences={{ ...preferences, theme }} save={save} close={close} words={words} />}
    {panel === 'inbox' && <Inbox pending={pending} domains={domains} close={close} words={words} />}
  </div>;
}

function usePending(domains: WorkbenchDomain[], pending: ShellPendingSummary, registrations: readonly WorkbenchRegistration[], location: string, api: ShellApi) {
  const [local, setLocal] = useState<ShellPendingSummary[]>([]);
  useBrowserEffect(() => {
    if (api.current?.() === false) return;
    let live = true;
    setLocal([]);
    const refresh = async () => {
      const adapters = registrations.filter((entry) => entry.pendingCountAdapter &&
        domains.some((domain) => domain.id === entry.id && domain.basePath === entry.basePath));
      const results = await Promise.allSettled(adapters.map(async (domain) => {
        if (api.current?.() === false) return { count: 0, items: [] };
        const summary = await invokePending(domain, domain.pendingCountAdapter!, () =>
          live && workbenchRegistry.getSnapshot().includes(domain) && (api.canInvoke ?? api.current)?.() !== false);
        const items = summary.items.filter(({ path }) => pathWithin(path, domain.basePath))
          .map((item) => ({ ...item, id: domain.id + ':' + item.id }));
        return { count: items.length === summary.items.length ? summary.count : items.reduce((sum, item) => sum + item.count, 0), items };
      }));
      if (live && api.current?.() !== false) setLocal(results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []));
    };
    void refresh();
    return () => { live = false; };
  }, [registrations, domains, location, api]);
  return useMemo(() => {
    const items = pending.items.filter(({ path }) => shellPath.safeParse(path).success &&
      domains.some(domain => pathWithin(path, domain.basePath)));
    const count = items.length === pending.items.length ? pending.count :
      items.reduce((sum, item) => sum + item.count, 0);
    return {
      count: local.reduce((sum, entry) => sum + entry.count, count),
      items: [...items, ...local.flatMap(entry => entry.items)],
    };
  }, [local, domains, pending]);
}
