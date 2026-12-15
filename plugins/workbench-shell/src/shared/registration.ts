import { z } from 'zod';

export const WORKBENCH_GROUPS = ['strategy', 'core-process', 'enabling'] as const;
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

export const shellPendingSummarySchema = z.object({
  count: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  items: z.array(z.object({
    id: z.string().min(1).max(100),
    label,
    path: shellPath,
    count: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  }).strict()).max(30),
}).strict();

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
  defaultCollapsed: z.boolean().optional(),
  children: z.array(link).max(30).optional(),
});
const setting = z.object({
  key: identifier, label, path: shellPath,
  scope: z.enum(['system', 'workbench']).optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

const baseRegistration = z.object({
  id: identifier,
  layoutMode: z.enum(['topbar', 'inset']).optional(),
  displayTitle: z.string().trim().min(1).max(24).refine((title) => !/[\r\n\u2028\u2029]/.test(title),
    'Use a single-line title').optional(),
  shortName: z.string().trim().min(2).max(24).refine((name) =>
    !/(?:工作台|\bworkbench)$/i.test(name) &&
    (/^[\p{Script=Han}]{2,4}$/u.test(name) || !/\p{Script=Han}/u.test(name)), 'Use a short label'),
  // Older bootstraps can still include the retired personal group.
  group: z.enum([...WORKBENCH_GROUPS, 'personal']),
  basePath: route.refine((path) => path !== '/'),
  legacyPaths: z.array(route.refine((path) => path !== '/')).max(12).optional(),
  menus: z.array(menu).max(7),
  settings: z.array(setting).max(20).optional(),
  requiredRoles: z.array(role).max(50).optional(),
}).strict();

export function menuLinks(menus: z.infer<typeof menu>[]) {
  return menus.flatMap(item => [item, ...item.children ?? []]);
}

function validRoutes(domain: z.infer<typeof baseRegistration>) {
  const entries = [...menuLinks(domain.menus), ...domain.settings ?? []];
  return new Set([domain.basePath, ...(domain.legacyPaths ?? [])]).size === 1 + (domain.legacyPaths?.length ?? 0) &&
    new Set(entries.map(({ key }) => key)).size === entries.length &&
    new Set(entries.map(({ path }) => path)).size === entries.length &&
    entries.every(({ path }) => pathWithin(path, domain.basePath));
}

export const workbenchDomainSchema = baseRegistration.refine(validRoutes, 'Menus and aliases must use unique routes in their workbench');
// Zod awaits argument validation before it invokes a promise-returning
// function. Put the per-call guard *inside* that boundary, not before it.
// The browser registry may come from a separately bundled domain. Preserve
// guarded dispatch across bundles and repeated parsing without exposing raw callbacks.
const dispatch = Symbol.for('soundworkbench.adapter.dispatch');
function adapter<A extends unknown[], R>(schema: z.ZodType<(...args: A) => Promise<R>>) {
  type Callback = (...args: A) => Promise<R>;
  type Checked = Callback & { [dispatch]?: (owner: object, current: () => boolean, ...args: A) => Promise<R> };
  function invoke(owner: object, callback: Checked, current: () => boolean, ...args: A) {
    const guarded = schema.parse((...values: A) => {
      if (!current()) throw new Error('Expired workbench adapter');
      const forward = callback[dispatch];
      return forward ? forward(owner, current, ...values) : callback.apply(owner, values);
    });
    return guarded(...args);
  }
  const field = z.custom<Callback>(value => typeof value === 'function').transform(value => {
    const validated = schema.parse(value);
    Object.defineProperty(validated, dispatch, {
      value: (owner: object, current: () => boolean, ...args: A) => invoke(owner, value, current, ...args),
    });
    return validated;
  });
  return { field, invoke };
}

const prefetch = adapter(z.function().args(shellPath).returns(z.promise(z.void())));
export const invokePrefetch = prefetch.invoke;
const search = adapter(z.function().args(z.string()).returns(z.promise(z.array(shellSearchResultSchema).max(30))));
const pending = adapter(z.function().args().returns(z.promise(shellPendingSummarySchema)));
export const invokeSearch = search.invoke;
export const invokePending = pending.invoke;

export const workbenchRegistrationSchema = baseRegistration.extend({
  prefetch: prefetch.field.optional(),
  searchAdapter: search.field.optional(),
  pendingCountAdapter: pending.field.optional(),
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
  roles?: string[];
  domains: WorkbenchDomain[];
  defaultLandingPath: string;
  roleLandingPath?: string;
  preferences: ShellPreferences;
  pending: ShellPendingSummary;
}
