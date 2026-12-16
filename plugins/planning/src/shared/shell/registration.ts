import { z } from 'zod';

export const WORKBENCH_GROUPS = ['personal', 'strategy', 'core-process', 'enabling'] as const;
const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const label = z.string().trim().min(1).max(100);
const role = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/);
const route = z.string().regex(/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/)
  .refine((path) => !/[\r\n]/.test(path), 'Use a local route');
export const shellPath = z.string().max(512).refine((value) =>
  !/[\\\u0000-\u0020\u007f]/.test(value) &&
  /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?)?$/.test(value.split(/[?#]/, 1)[0] ?? ''),
'Use a local workbench path');

export function pathWithin(path: string, base: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0]?.replace(/\/$/, '') || '/';
  return pathname === base || pathname.startsWith(base + '/');
}

const emailAddress = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u;
const formattedPhone = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\b\d{2,4})[\s.-]\d{2,4}[\s.-]\d{3,4}\b|\+\d{8,15}\b/;
const contactField = /^(?:email(?:_?address)?|phone(?:_?number)?|mobile(?:_?number)?|employee_?(?:id|number)|user_?id)$/i;

export function hasContactData(value: string): boolean {
  return emailAddress.test(value) || formattedPhone.test(value);
}

function publicResultPath(path: string): boolean {
  const url = new URL(path, 'https://example.invalid');
  try {
    return !hasContactData(decodeURIComponent(url.hash)) && [...url.searchParams].every(([key, value]) =>
      !contactField.test(key) && !hasContactData(value));
  } catch {
    return false;
  }
}

export const shellSearchResultSchema = z.object({
  id: z.string().min(1).max(300),
  label,
  path: shellPath.pipe(z.string().refine(publicResultPath)),
  detail: z.string().max(300).optional(),
}).strict().refine(({ id, label, detail }) =>
  ![id, label, detail ?? ''].some(hasContactData), 'Use business identifiers and labels');

export const shellPendingItemSchema = z.object({
  id: z.string().min(1).max(100),
  label,
  path: shellPath,
  count: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  dedupeKey: z.string().min(1).max(160).optional(),
  round: z.number().int().min(1).max(999).optional(),
  actionableByUserId: z.string().min(1).max(64).optional(),
}).strict();

export const shellPendingSummarySchema = z.object({
  count: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  items: z.array(shellPendingItemSchema).max(30),
}).strict();

export const shellAdapterActorSchema = z.object({
  userId: z.string().min(1).max(64).optional(),
  roles: z.array(role).max(50).readonly().optional(),
}).strict();

export type ShellAdapterActor = z.infer<typeof shellAdapterActorSchema>;
export type ShellPendingItem = z.infer<typeof shellPendingItemSchema>;

const link = z.object({
  key: identifier,
  label,
  path: shellPath,
  alert: z.enum(['red', 'orange']).optional(),
  badge: z.number().int().nonnegative().optional(),
}).strict();

const menu = link.extend({
  icon: identifier.optional(),
  group: label.optional(),
  children: z.array(link).max(30).optional(),
});

const setting = z.object({
  key: identifier,
  label,
  path: shellPath,
  scope: z.enum(['system', 'workbench']).optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

const baseRegistration = z.object({
  id: identifier,
  shortName: z.string().trim().min(2).max(24).refine((name) =>
    !/(?:工作台|\bworkbench)$/i.test(name) &&
    (/^[\p{Script=Han}]{2,4}$/u.test(name) || !/\p{Script=Han}/u.test(name)), 'Use a short label'),
  group: z.enum(WORKBENCH_GROUPS),
  basePath: route.refine((path) => path !== '/'),
  layoutMode: z.enum(['topbar', 'inset']).optional(),
  displayTitle: z.string().trim().min(1).max(24).refine((title) => !/[\r\n\u2028\u2029]/.test(title),
    'Use a single-line display title').optional(),
  legacyPaths: z.array(route.refine((path) => path !== '/')).max(12).optional(),
  menus: z.array(menu).max(7),
  settings: z.array(setting).max(20).optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

export function menuLinks(menus: z.infer<typeof menu>[]) {
  return menus.flatMap((item) => [item, ...(item.children ?? [])]);
}

function validRoutes(domain: z.infer<typeof baseRegistration>) {
  const links = [...menuLinks(domain.menus), ...(domain.settings ?? [])];
  return new Set([domain.basePath, ...(domain.legacyPaths ?? [])]).size === 1 + (domain.legacyPaths?.length ?? 0) &&
    new Set(links.map(({ key }) => key)).size === links.length &&
    new Set(links.map(({ path }) => path)).size === links.length &&
    links.every(({ path }) => pathWithin(path, domain.basePath));
}

type SearchAdapter = (query: string, signal?: AbortSignal, context?: ShellAdapterActor | Record<string, unknown>) => Promise<ShellSearchResult[]>;
type PendingCountAdapter = (actor?: ShellAdapterActor) => Promise<ShellPendingSummary>;

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!value || typeof value !== 'object') return false;
  if (typeof AbortSignal !== 'undefined' && value instanceof AbortSignal) return true;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.aborted === 'boolean' &&
    typeof candidate.addEventListener === 'function' &&
    typeof candidate.removeEventListener === 'function';
}

const abortSignalSchema = z.custom<AbortSignal>(isAbortSignal);
const telemetrySearchContextSchema = z.custom<Record<string, unknown>>((value) => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return isAbortSignal(record.signal) &&
    Number.isSafeInteger(record.deadlineAtMs) &&
    Number.isSafeInteger(record.limit) &&
    (record.limit as number) >= 0 &&
    typeof record.reportCategory === 'function';
});
const searchContextSchema = z.union([shellAdapterActorSchema, telemetrySearchContextSchema]);

const searchArgsSchema = z.union([
  z.tuple([z.string()]),
  z.tuple([z.string(), abortSignalSchema.optional()]),
  z.tuple([z.string(), abortSignalSchema.optional(), searchContextSchema.optional()]),
]).transform(([query, signal, context]): [string] | [string, AbortSignal | undefined] | [string, AbortSignal | undefined, ShellAdapterActor | Record<string, unknown>] => {
  if (context !== undefined) return [query, signal, context];
  if (signal !== undefined) return [query, signal];
  return [query];
});

const pendingArgsSchema = z.union([
  z.tuple([]),
  z.tuple([shellAdapterActorSchema.optional()]),
]).transform(([actor]): [] | [ShellAdapterActor] => (actor === undefined ? [] : [actor]));

const searchAdapterSchema = z.custom<SearchAdapter>((value) => typeof value === 'function').transform((fn): SearchAdapter =>
  async (...args) => {
    const parsed = await searchArgsSchema.parseAsync(args);
    const result = await (parsed.length === 3
      ? fn(parsed[0], parsed[1], parsed[2])
      : parsed.length === 2 ? fn(parsed[0], parsed[1]) : fn(parsed[0]));
    return z.array(shellSearchResultSchema).max(30).parseAsync(result);
  });

const pendingCountAdapterSchema = z.custom<PendingCountAdapter>((value) => typeof value === 'function').transform((fn): PendingCountAdapter =>
  async (...args) => {
    const parsed = await pendingArgsSchema.parseAsync(args);
    const result = await (parsed.length === 1 ? fn(parsed[0]) : fn());
    return shellPendingSummarySchema.parseAsync(result);
  });

export const workbenchDomainSchema = baseRegistration.refine(validRoutes, 'Menus and aliases must use unique routes in their workbench');
export const workbenchRegistrationSchema = baseRegistration.extend({
  prefetch: z.function().args(shellPath).returns(z.promise(z.void())).optional(),
  searchAdapter: searchAdapterSchema.optional(),
  pendingCountAdapter: pendingCountAdapterSchema.optional(),
}).refine(validRoutes, 'Menus and aliases must use unique routes in their workbench');

export type WorkbenchDomain = z.infer<typeof workbenchDomainSchema>;
export type WorkbenchRegistration = z.infer<typeof workbenchRegistrationSchema>;
export type ShellSearchResult = z.infer<typeof shellSearchResultSchema>;
export type ShellPendingSummary = z.infer<typeof shellPendingSummarySchema>;
export type ShellTheme = 'system' | 'light' | 'dark';

export interface ShellPreferences {
  favorites: string[];
  defaultHome: string | null;
  theme: ShellTheme;
}

export interface ShellBootstrap {
  viewerKey?: string;
  domains: WorkbenchDomain[];
  defaultLandingPath: string;
  roleLandingPath?: string;
  preferences: ShellPreferences;
  pending: ShellPendingSummary;
}
