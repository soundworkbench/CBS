import { z } from 'zod';
import { COMPANY_ROUTES, INSIGHTS_MENUS } from './insights-menus';

const groups = ['personal', 'strategy', 'core-process', 'enabling'] as const;
const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const label = z.string().trim().min(1).max(100);
const route = z.string().regex(/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/)
  .refine((value) => !/[\r\n]/.test(value));
const localPath = z.string().max(512).refine((value) => {
  const pathname = value.split(/[?#]/, 1)[0] ?? '';
  return !/[\\\u0000-\u0020\u007f]/.test(value) &&
    /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?)?$/.test(pathname);
});

export function pathWithin(path: string, base: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/';
  return pathname === base || pathname.startsWith(base + '/');
}

const emailAddress = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u;
const formattedPhone = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\b\d{2,4})[\s.-]\d{2,4}[\s.-]\d{3,4}\b|\+\d{8,15}\b/;
const personalField = /^(?:email(?:_?address)?|phone(?:_?number)?|mobile(?:_?number)?|employee_?(?:id|number)|user_?id)$/i;

function hasContactData(value: string): boolean {
  return emailAddress.test(value) || formattedPhone.test(value);
}

function publicResultPath(value: string): boolean {
  const url = new URL(value, 'https://example.invalid');
  try {
    if (hasContactData(decodeURIComponent(url.hash))) return false;
    return [...url.searchParams].every(([key, item]) => !personalField.test(key) && !hasContactData(item));
  } catch {
    return false;
  }
}

export const shellSearchResultSchema = z.object({
  id: z.string().min(1).max(300),
  label,
  path: localPath.pipe(z.string().refine(publicResultPath)),
  detail: z.string().max(300).optional(),
}).strict().refine((item) => ![item.id, item.label, item.detail ?? ''].some(hasContactData));

export const shellPendingItemSchema = z.object({
  id: z.string().min(1).max(100),
  label,
  path: localPath,
  count: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  dedupeKey: z.string().min(1).max(160).optional(),
  round: z.number().int().min(1).max(999).optional(),
  actionableByUserId: z.string().min(1).max(64).optional(),
}).strict();

export const shellPendingSummarySchema = z.object({
  count: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  items: z.array(shellPendingItemSchema).max(30),
}).strict();

const role = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/);
const roles = z.array(role).max(50);

export const shellAdapterActorSchema = z.object({
  userId: z.string().min(1).max(64).optional(),
  roles: z.array(role).max(50).readonly().optional(),
}).strict();

export type ShellAdapterActor = z.infer<typeof shellAdapterActorSchema>;
export type ShellPendingItem = z.infer<typeof shellPendingItemSchema>;
const menuLink = z.object({
  key: identifier,
  label,
  path: localPath,
  alert: z.enum(['red', 'orange']).optional(),
  badge: z.number().int().nonnegative().optional(),
}).strict();

const menuSchema = menuLink.extend({
  icon: z.enum([
    'home', 'grid', 'dashboard', 'folder', 'check', 'chart', 'calendar',
    'list', 'tasks', 'users', 'database', 'network', 'file', 'audit',
    'radar', 'newspaper', 'book', 'gavel', 'package', 'building', 'trending',
  ]).optional(),
  group: label.optional(),
  children: z.array(menuLink).max(30).optional(),
}).strict();

const settingSchema = z.object({
  key: identifier,
  label,
  path: route,
  scope: z.enum(['workbench', 'system']).optional(),
  requiredRoles: roles.optional(),
}).strict();

const domainSchema = z.object({
  id: identifier,
  layoutMode: z.enum(['topbar', 'inset']).optional(),
  displayTitle: z.string().trim().min(1).max(24).refine((title) => !/[\r\n\u2028\u2029]/.test(title)).optional(),
  shortName: z.string().trim().min(2).max(24).refine((name) => {
    if (/(?:工作台|\bworkbench)$/i.test(name)) return false;
    return !/\p{Script=Han}/u.test(name) || /^[\p{Script=Han}]{2,4}$/u.test(name);
  }),
  group: z.enum(groups),
  basePath: route,
  legacyPaths: z.array(route).max(12).optional(),
  menus: z.array(menuSchema).max(7),
  settings: z.array(settingSchema).max(20).optional(),
  requiredRoles: roles.optional(),
}).strict();

type Domain = z.infer<typeof domainSchema>;

export function workbenchRoutes({ id, menus, settings = [] }: Domain) {
  const extra = id === 'insights' ? COMPANY_ROUTES : [];
  return [...menus.flatMap((menu) => [menu, ...(menu.children ?? [])]), ...extra, ...settings];
}

function validRoutes(domain: Domain): boolean {
  const aliases = domain.legacyPaths ?? [];
  const { basePath } = domain;
  const entries = workbenchRoutes(domain);
  const paths = entries.map(({ path }) => path.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/');
  return new Set([basePath, ...aliases]).size === 1 + aliases.length &&
    new Set(entries.map(({ key }) => key)).size === entries.length &&
    new Set(paths).size === entries.length &&
    paths.every((path) => pathWithin(path, basePath));
}

export type CategoryReport = {
  category: 'news' | 'tenders' | 'companies' | 'products' | 'markets';
  elapsedMs: number;
  count: number;
  status: 'ok' | 'partial' | 'timeout' | 'error' | 'aborted' | 'skipped';
  reason?: 'deadline' | 'client_abort' | 'source_error' | 'policy' | 'budget' | 'missing_source' | 'scan_limit';
  truncated?: boolean;
};

export type SearchContext = Readonly<{
  signal: AbortSignal;
  deadlineAtMs: number;
  limit: number;
  reportCategoryStart?: (category: CategoryReport['category']) => void;
  reportCategory: (event: CategoryReport) => void;
}>;

export type SearchAdapterContext = SearchContext | ShellAdapterActor;

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!value || typeof value !== 'object') return false;
  if (typeof AbortSignal !== 'undefined' && value instanceof AbortSignal) return true;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.aborted === 'boolean' &&
    typeof candidate.addEventListener === 'function' &&
    typeof candidate.removeEventListener === 'function';
}

export const searchContextSchema = z.custom<SearchContext>((value) => isAbortSignal(value?.signal) &&
  Number.isSafeInteger(value.deadlineAtMs) && Number.isSafeInteger(value.limit) && value.limit >= 0 &&
  typeof value.reportCategory === 'function');

type SearchAdapterFn = (query: string, signal?: AbortSignal, ctx?: SearchAdapterContext) => Promise<ShellSearchResult[]>;
type PendingCountAdapterFn = (actor?: ShellAdapterActor) => Promise<ShellPendingSummary>;

const abortSignalSchema = z.custom<AbortSignal>(isAbortSignal);
const searchAdapterContextSchema = z.union([shellAdapterActorSchema, searchContextSchema]);

const searchArgsSchema = z.union([
  z.tuple([z.string()]),
  z.tuple([z.string(), abortSignalSchema.optional()]),
  z.tuple([z.string(), abortSignalSchema.optional(), searchAdapterContextSchema.optional()]),
]).transform(([query, signal, ctx]): [string] | [string, AbortSignal | undefined] | [string, AbortSignal | undefined, SearchAdapterContext] => {
  if (ctx !== undefined) return [query, signal, ctx];
  if (signal !== undefined) return [query, signal];
  return [query];
});

const pendingArgsSchema = z.union([
  z.tuple([]),
  z.tuple([shellAdapterActorSchema.optional()]),
]).transform(([actor]): [] | [ShellAdapterActor] => (actor === undefined ? [] : [actor]));

const searchAdapterSchema = z.custom<SearchAdapterFn>((value) => typeof value === 'function').transform((fn): SearchAdapterFn =>
  async (...args) => {
    const parsed = await searchArgsSchema.parseAsync(args);
    const result = await (parsed.length === 3
      ? fn(parsed[0], parsed[1], parsed[2])
      : parsed.length === 2 ? fn(parsed[0], parsed[1]) : fn(parsed[0]));
    return z.array(shellSearchResultSchema).max(30).parseAsync(result);
  });

const pendingCountAdapterSchema = z.custom<PendingCountAdapterFn>((value) => typeof value === 'function').transform((fn): PendingCountAdapterFn =>
  async (...args) => {
    const parsed = await pendingArgsSchema.parseAsync(args);
    const result = await (parsed.length === 1 ? fn(parsed[0]) : fn());
    return shellPendingSummarySchema.parseAsync(result);
  });

export const workbenchDomainSchema = domainSchema.refine(validRoutes);
export const workbenchRegistrationSchema = domainSchema.extend({
  prefetch: z.function().args(localPath).returns(z.promise(z.void())).optional(),
  searchAdapter: searchAdapterSchema.optional(),
  pendingCountAdapter: pendingCountAdapterSchema.optional(),
}).refine(validRoutes);

export type WorkbenchRegistration = Omit<z.infer<typeof workbenchRegistrationSchema>, 'searchAdapter'> & {
  searchAdapter?: SearchAdapterFn;
};
export type ShellSearchResult = z.infer<typeof shellSearchResultSchema>;
export type ShellPendingSummary = z.infer<typeof shellPendingSummarySchema>;

const insights = workbenchDomainSchema.parse({
  id: 'insights',
  layoutMode: 'inset',
  displayTitle: '洞察工作台',
  shortName: '洞察',
  group: 'strategy',
  basePath: '/insights',
  legacyPaths: ['/insights-workbench'],
  menus: INSIGHTS_MENUS,
  settings: [
    { key: 'sync', label: '数据同步', path: '/insights/settings/sync', scope: 'workbench' },
    { key: 'access', label: '只读数据与 MCP 接入', path: '/insights/settings/access', scope: 'workbench' },
    { key: 'follows', label: '关注偏好', path: '/insights/settings/follows', scope: 'workbench' },
  ],
});
for (const entry of workbenchRoutes(insights)) Object.freeze(entry);
for (const menu of insights.menus) Object.freeze(menu.children);
Object.freeze(insights.settings);
Object.freeze(insights.menus);
Object.freeze(insights.legacyPaths);

export const insightsWorkbench = Object.freeze(insights);
