import { readPreviewUserId, type TodayFocusWindowDays } from './api';

export interface TodayFocusUrlState {
  scope?: 'self' | 'team';
  windowDays: TodayFocusWindowDays;
  channelGroup: string | null;
}

const ALLOWED_WINDOWS = new Set<number>([7, 30, 90]);

export function readTodayFocusUrlState(): TodayFocusUrlState {
  try {
    if (typeof window === 'undefined' || !window.location?.search) {
      return { windowDays: 30, channelGroup: null };
    }
    const sp = new URLSearchParams(window.location.search);
    const scopeRaw = sp.get('scope');
    const scope = scopeRaw === 'self' || scopeRaw === 'team' ? scopeRaw : undefined;
    const winNum = Number(sp.get('windowDays'));
    const windowDays = ALLOWED_WINDOWS.has(winNum) ? (winNum as TodayFocusWindowDays) : 30;
    const channelGroup = sp.get('channelGroup')?.trim() || null;
    return { scope, windowDays, channelGroup };
  } catch {
    return { windowDays: 30, channelGroup: null };
  }
}

export function writeTodayFocusUrlState(state: TodayFocusUrlState) {
  try {
    if (typeof window === 'undefined' || !window.history?.replaceState || !window.location) return;
    const current = new URLSearchParams(window.location.search);
    current.delete('scope');
    current.delete('windowDays');
    current.delete('channelGroup');

    if (state.scope) current.set('scope', state.scope);
    if (state.windowDays !== 30) current.set('windowDays', String(state.windowDays));
    if (state.channelGroup) current.set('channelGroup', state.channelGroup);

    const qs = current.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  } catch {
    // Ignore history write errors in restricted environments.
  }
}

function appendPreview(sp: URLSearchParams) {
  const preview = readPreviewUserId();
  if (preview !== null) sp.set('previewUserId', preview);
}

function buildPath(pathname: string, params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  appendPreview(sp);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') sp.set(key, value);
  }
  const qs = sp.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function withPreviewParam(relativePath: string): string {
  const preview = readPreviewUserId();
  if (preview === null) return relativePath;
  const [base, query = ''] = relativePath.split('?');
  const sp = new URLSearchParams(query);
  if (!sp.has('previewUserId')) sp.set('previewUserId', preview);
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}

export function buildCardTargetPath(
  card: 'pendingLeads' | 'stagnantDeals' | 'activeBlockers' | 'expiringAccounts',
  view: 'personal' | 'management',
): string {
  const viewParam = view === 'management' ? 'management' : undefined;
  switch (card) {
    case 'pendingLeads':
      return buildPath('/crm/leads', { view: viewParam, overdue: 'true' });
    case 'stagnantDeals':
      return buildPath('/crm/deals', { view: viewParam, health: 'attention' });
    case 'activeBlockers':
      return buildPath('/crm/deals', { view: viewParam, blockers: 'open' });
    case 'expiringAccounts':
      return buildPath('/crm/accounts', { view: viewParam, segment: 'expiring' });
  }
}

export function buildLeadAnalyticsPath(options: {
  view: 'personal' | 'management';
  windowDays: TodayFocusWindowDays;
  windowFrom: string;
  windowTo: string;
  status?: string;
  source?: string;
  cohort?: 'valid' | 'all' | 'invalid';
}): string {
  const dateParams: Record<string, string | undefined> =
    options.windowDays === 7
      ? { dateRange: '7d' }
      : options.windowDays === 30
        ? { dateRange: '30d' }
        : { dateRange: 'custom', dateFrom: options.windowFrom, dateTo: options.windowTo };

  return buildPath('/crm/leads', {
    view: options.view === 'management' ? 'management' : undefined,
    status: options.status,
    source: options.source,
    cohort: options.cohort,
    ...dateParams,
  });
}

export function buildConvertedDealsPath(view: 'personal' | 'management'): string {
  return buildPath('/crm/deals', {
    view: view === 'management' ? 'management' : undefined,
  });
}

export function formatPercentRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}
