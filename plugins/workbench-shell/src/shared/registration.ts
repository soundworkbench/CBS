import { z } from 'zod';
import type { BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';

export const WORKBENCH_GROUPS = ['strategy', 'core-process', 'enabling'] as const;
export const workbenchIdPattern = /^[a-z][a-z0-9-]{0,47}$/;
const identifier = z.string().regex(workbenchIdPattern);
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

export interface ShellTelemetrySearchContext {
  readonly signal: AbortSignal;
  readonly deadlineAtMs: number;
  readonly limit: number;
  readonly reportCategoryStart?: (category: string) => void;
  readonly reportCategory: (event: unknown) => void;
  readonly userId?: string;
  readonly roles?: readonly string[];
}

export type ShellSearchContext = ShellAdapterActor | ShellTelemetrySearchContext;

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!value || typeof value !== 'object') return false;
  if (typeof AbortSignal !== 'undefined' && value instanceof AbortSignal) return true;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.aborted === 'boolean' &&
    typeof candidate.addEventListener === 'function' &&
    typeof candidate.removeEventListener === 'function';
}

const shellSearchSignalSchema = z.custom<AbortSignal>(isAbortSignal, 'Expected AbortSignal');

const telemetrySearchContextSchema = z.custom<ShellTelemetrySearchContext>((value) => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return isAbortSignal(record.signal) &&
    Number.isSafeInteger(record.deadlineAtMs) &&
    Number.isSafeInteger(record.limit) &&
    (record.limit as number) >= 0 &&
    typeof record.reportCategory === 'function' &&
    (record.reportCategoryStart === undefined || typeof record.reportCategoryStart === 'function') &&
    (record.userId === undefined || (typeof record.userId === 'string' && record.userId.length >= 1 && record.userId.length <= 64)) &&
    (record.roles === undefined || z.array(role).max(50).safeParse(record.roles).success);
});

export const shellSearchContextSchema: z.ZodType<ShellSearchContext> = z.union([
  shellAdapterActorSchema,
  telemetrySearchContextSchema,
]);

const link = z.object({
  key: identifier,
  label,
  path: shellPath,
  alert: z.enum(['red', 'orange']).optional(),
  badge: z.number().int().nonnegative().optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

const menu = link.extend({
  icon: identifier.optional(),
  group: label.optional(),
  defaultCollapsed: z.boolean().optional(),
  children: z.array(link).max(30).optional(),
});
const setting = z.object({
  key: identifier, label, path: shellPath,
  scope: z.enum(['system', 'workbench']).optional(),
  section: z.enum(['tools', 'admin']).optional(),
  icon: identifier.optional(),
  meta: z.string().trim().min(1).max(32).optional(),
  consolidatesSystemKeys: z.array(identifier).max(20).optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

const blueprintMeta = z.object({ route: route.optional(), label: label.optional() }).strict();
type LoadBlueprint = () => BlueprintWorkbenchSpec | Promise<BlueprintWorkbenchSpec>;

const baseRegistration = z.object({
  id: identifier,
  systemBlueprint: blueprintMeta.optional(),
  layoutMode: z.enum(['topbar', 'inset']).optional(),
  displayTitle: z.string().trim().min(1).max(24).refine((title) => !/[\r\n\u2028\u2029]/.test(title),
    'Use a single-line title').optional(),
  shortName: z.string().trim().min(2).max(24).refine((name) =>
    !/(?:工作台|\bworkbench)$/i.test(name) &&
    (/^[\p{Script=Han}]{2,4}$/u.test(name) || !/\p{Script=Han}/u.test(name)), 'Use a short label'),
  // Older bootstraps can still include the retired personal group.
  group: z.enum([...WORKBENCH_GROUPS, 'personal']),
  basePath: route.refine((path) => path !== '/'),
  legacyPaths: z.array(route.refine((path) => path !== '/')).max(20).optional(),
  menus: z.array(menu).max(7),
  settings: z.array(setting).max(20).optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

export function menuLinks(menus: z.infer<typeof menu>[]) {
  return menus.flatMap(item => [item, ...item.children ?? []]);
}

function validRoutes(domain: z.infer<typeof baseRegistration>) {
  if (domain.systemBlueprint?.route && !pathWithin(domain.systemBlueprint.route, domain.basePath) && !pathWithin(domain.systemBlueprint.route, '/blueprint')) return false;
  const entries = [...menuLinks(domain.menus), ...domain.settings ?? []];
  return new Set([domain.basePath, ...(domain.legacyPaths ?? [])]).size === 1 + (domain.legacyPaths?.length ?? 0) &&
    new Set(entries.map(({ key }) => key)).size === entries.length &&
    new Set(entries.map(({ path }) => path)).size === entries.length &&
    entries.every(({ path }) => pathWithin(path, domain.basePath));
}

export const workbenchDomainSchema = baseRegistration.refine(validRoutes, 'Menus and aliases must use unique routes in their workbench');
export type WorkbenchDomain = z.infer<typeof workbenchDomainSchema>;

export interface ShellMenuResolverContext {
  userId: string;
  roles: readonly string[];
}
export type WorkbenchMenu = WorkbenchDomain['menus'][number];
export type ResolveWorkbenchMenus = (
  ctx: ShellMenuResolverContext,
  menus: readonly WorkbenchMenu[],
) => readonly WorkbenchMenu[] | Promise<readonly WorkbenchMenu[]>;
// Zod awaits argument validation before it invokes a promise-returning
// function. Put the per-call guard *inside* that boundary, not before it.
// The browser registry may come from a separately bundled domain. Preserve
// guarded dispatch across bundles and repeated parsing without exposing raw callbacks.
const dispatch = Symbol.for('soundworkbench.adapter.dispatch');
function adapter<A extends unknown[], R>(argsSchema: z.ZodType<A, z.ZodTypeDef, unknown>, returnSchema: z.ZodType<R>) {
  type Callback = (...args: A) => Promise<R>;
  type Checked = Callback & { [dispatch]?: (owner: object, current: () => boolean, ...args: A) => Promise<R> };
  function wrap(fn: Callback, guard?: () => void): Callback {
    return async (...values: A) => {
      const parsedArgs = await argsSchema.parseAsync(values);
      guard?.();
      const result = await fn(...parsedArgs);
      return returnSchema.parseAsync(result);
    };
  }
  function invoke(owner: object, callback: Checked, current: () => boolean, ...args: A) {
    const guarded = wrap(
      (...values: A) => {
        const forward = callback[dispatch];
        return forward ? forward(owner, current, ...values) : callback.apply(owner, values);
      },
      () => { if (!current()) throw new Error('Expired workbench adapter'); },
    );
    return guarded(...args);
  }
  const field = z.custom<Callback>(value => typeof value === 'function').transform(value => {
    const validated = wrap(value);
    Object.defineProperty(validated, dispatch, {
      value: (owner: object, current: () => boolean, ...args: A) => invoke(owner, value, current, ...args),
    });
    return validated;
  });
  return { field, invoke };
}

type SearchArgs = [query: string, signal?: AbortSignal, context?: ShellSearchContext];
type PendingArgs = [actor?: ShellAdapterActor];

const searchArgsSchema: z.ZodType<SearchArgs, z.ZodTypeDef, unknown> = z.union([
  z.tuple([z.string()]),
  z.tuple([z.string(), shellSearchSignalSchema.optional()]),
  z.tuple([z.string(), shellSearchSignalSchema.optional(), shellSearchContextSchema.optional()]),
]).transform(([query, signal, context]): SearchArgs => {
  if (context !== undefined) return [query, signal, context];
  if (signal !== undefined) return [query, signal];
  return [query];
});

const pendingArgsSchema: z.ZodType<PendingArgs, z.ZodTypeDef, unknown> = z.union([
  z.tuple([]),
  z.tuple([shellAdapterActorSchema.optional()]),
]).transform(([actor]): PendingArgs => (actor === undefined ? [] : [actor]));

const prefetch = adapter(z.tuple([shellPath]), z.void());
export const invokePrefetch = prefetch.invoke;
const search = adapter(searchArgsSchema, z.array(shellSearchResultSchema).max(30));
const pending = adapter(pendingArgsSchema, shellPendingSummarySchema);
export const invokeSearch = search.invoke;
export const invokePending = pending.invoke;

export const workbenchRegistrationSchema = baseRegistration.extend({
  systemBlueprint: blueprintMeta.extend({
    loadSpec: z.custom<LoadBlueprint>(value => typeof value === 'function').optional(),
  }).optional(),
  resolveMenus: z.custom<ResolveWorkbenchMenus>(value => typeof value === 'function').optional(),
  prefetch: prefetch.field.optional(),
  searchAdapter: search.field.optional(),
  pendingCountAdapter: pending.field.optional(),
}).refine(validRoutes, 'Menus and aliases must use unique routes in their workbench');

export type WorkbenchRegistration = z.infer<typeof workbenchRegistrationSchema>;

/** Safe to pass to navigation or bootstrap without invoking or exposing a local loader. */
export function resolveDomainBlueprintMeta({ id, systemBlueprint }: WorkbenchDomain) {
  if (!systemBlueprint) return undefined;
  return { route: systemBlueprint.route ?? '/blueprint/' + encodeURIComponent(id), label: systemBlueprint.label ?? '系统蓝图' };
}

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
  roles?: string[];
  designStudio?: { enabled: boolean; origin: string | null };
  domains: WorkbenchDomain[];
  defaultLandingPath: string;
  roleLandingPath?: string;
  preferences: ShellPreferences;
  pending: ShellPendingSummary;
}
