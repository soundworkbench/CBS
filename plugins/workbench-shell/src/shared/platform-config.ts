import type { PlatformConfigDefinition, PlatformConfigRegistry } from './server-registry';
import { z } from 'zod';

export const configName = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const unique = (items: string[]) => new Set(items).size === items.length;
const configRoles = z.array(identifier.refine(name => !/^(anonymous|guest)$/i.test(name))).max(256).refine(unique);

export const productLines = z.object({
  items: z.array(z.object({
    code: identifier, label: z.string().min(1).max(128).refine(s => s.trim() === s),
    enabled: z.boolean(), order: z.number().int().safe(),
  }).strict()).max(4096).refine(items => unique(items.map(item => item.code))),
}).strict();

const dates = z.array(z.string().date()).max(4096);
export const workCalendar = z.object({
  utcOffsetMinutes: z.number().int().min(-720).max(840), holidays: dates, workdays: dates,
}).strict().refine(({ holidays, workdays }) => unique([...holidays, ...workdays]));
export type WorkCalendar = z.infer<typeof workCalendar>;
const defaultCalendar: WorkCalendar = { utcOffsetMinutes: 480, holidays: [], workdays: [] };

const hour = 3600000;
const day = 24 * hour;
type Instant = Date | string | number;

function localTime(input: Instant, offset: number) {
  const time = new Date(input).getTime() + offset;
  if (!Number.isFinite(time)) throw new RangeError('Invalid date');
  return time;
}

function schedule(input: WorkCalendar) {
  const calendar = workCalendar.parse(input);
  const holidays = new Set(calendar.holidays);
  const workdays = new Set(calendar.workdays);
  return {
    offset: calendar.utcOffsetMinutes * 60000,
    working(time: number) {
      const date = new Date(time);
      const key = date.toISOString().slice(0, 10);
      return workdays.has(key) || (!holidays.has(key) && ![0, 6].includes(date.getUTCDay()));
    },
  };
}

// The calendar specifies whole local dates, with no shift or lunch boundaries.
export function workingHoursBetween(start: Instant, end: Instant, calendar = defaultCalendar) {
  const { offset, working } = schedule(calendar);
  const limit = localTime(end, offset);
  let elapsed = 0;
  for (let time = localTime(start, offset); time < limit;) {
    const next = Math.min(limit, (Math.floor(time / day) + 1) * day);
    if (working(time)) elapsed += next - time;
    time = next;
  }
  return elapsed / hour;
}

export function addWorkingDays(start: Instant, count: number, calendar = defaultCalendar) {
  if (!Number.isSafeInteger(count) || Math.abs(count) > 100000000) throw new RangeError('Invalid day count');
  const { offset, working } = schedule(calendar);
  let time = localTime(start, offset);
  for (let remaining = Math.abs(count); remaining > 0;) {
    time += Math.sign(count) * day;
    if (working(time)) remaining--;
  }
  return new Date(time - offset);
}

export const rbacPolicies = z.object({
  rules: z.array(z.object({
    domain: configName, action: identifier, allowedRoles: configRoles,
    dataScope: identifier.optional(), mcpTier: z.enum(['read', 'controlled_write']).optional(),
  }).strict()).max(4096).refine(rules => unique(rules.map(r => r.domain + '/' + r.action))),
}).strict();
export type RbacPolicies = z.infer<typeof rbacPolicies>;

export function canPerformPolicyAction(actorRoles: readonly string[], policy: unknown, domain: string, action: string) {
  const parsed = rbacPolicies.safeParse(policy);
  const roles = configRoles.safeParse(actorRoles);
  if (!parsed.success || !roles.success) return false;
  const rule = parsed.data.rules.find(r => r.domain === domain && r.action === action);
  return rule?.allowedRoles.some(role => roles.data.includes(role)) === true;
}

const privateField = /^(?:proto|constructor|prototype|toJSON)$|(?:user(?:id|name)|realname|fullname|nickname|email|mobile|phone|address|openid|unionid|employeeid|idcard|password|token|secret|apikey)s?$/i;
const personalData = /@|(?:ou|on|oc)_[a-z0-9]{10,}|\d{17}[\dx]|1[3-9]\d{9}|\+\d{8,15}|[\u0000-\u001f]/i;
function publicText(value: string) {
  const normalized = value.normalize('NFKC').replace(/\p{Cf}/gu, '');
  return value.length <= 4096 && !personalData.test(normalized.replace(/[ ().-]/g, ''));
}

function publicJson(value: unknown, depth = 0): boolean {
  if (depth > 16) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && publicText(String(value));
  if (typeof value === 'string') return publicText(value);
  if (Array.isArray(value)) return value.every(item => publicJson(item, depth + 1));
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.entries(value).every(([key, item]) =>
    publicText(key) && !privateField.test(key.normalize('NFKC').replace(/[-_ ]/g, '')) && publicJson(item, depth + 1));
}

export function validConfigValue(definition: PlatformConfigDefinition, value: unknown): boolean {
  try {
    return value != null && publicJson(value) && JSON.stringify(value).length <= 524288 &&
      definition.validate(structuredClone(value)) === true;
  } catch {
    return false;
  }
}

export function createPlatformConfigRegistry(): PlatformConfigRegistry {
  const definitions = new Map<string, Readonly<PlatformConfigDefinition>>();
  const registry: PlatformConfigRegistry = {
    register(definition) {
      const { namespace, module, title, defaultValue } = definition;
      const key = namespace + '/' + module;
      if (!configName.safeParse(namespace).success || !configName.safeParse(module).success || definitions.has(key) ||
          typeof title !== 'string' || !title.trim() || !publicText(title) ||
          !publicJson([namespace, module, definition.editableRoles, definition.readRoles]) ||
          !validConfigValue(definition, defaultValue)) throw new Error('Invalid or duplicate platform config');
      const initial = structuredClone(defaultValue);
      const entry = Object.freeze({
        namespace, module, title, validate: definition.validate,
        get defaultValue() { return structuredClone(initial); },
        editableRoles: Object.freeze(configRoles.parse(definition.editableRoles)),
        readRoles: Object.freeze(configRoles.parse(definition.readRoles)),
      });
      definitions.set(key, entry);
      return () => { if (definitions.get(key) === entry) definitions.delete(key); };
    },
    get: (namespace, module) => definitions.get(namespace + '/' + module),
    list: namespace => [...definitions.values()].filter(entry => namespace === undefined || namespace === entry.namespace),
  };
  const admins = ['root', 'admin'];
  const readers = [...admins, 'member', 'platform_reader'];
  function builtin(module: string, title: string, defaultValue: unknown, schema: z.ZodTypeAny, readRoles = readers) {
    registry.register({ namespace: 'platform', module, title, defaultValue, readRoles, editableRoles: admins,
      validate: value => schema.safeParse(value).success });
  }
  builtin('product_lines', 'Product lines', { items: [] }, productLines);
  builtin('work_calendar', 'Work calendar', defaultCalendar, workCalendar);
  builtin('rbac_policies', 'Access policies', { rules: [] }, rbacPolicies, admins);
  return registry;
}
