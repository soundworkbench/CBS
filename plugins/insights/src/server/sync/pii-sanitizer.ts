import { SourceIdSchema, type Json, type JsonObject } from './contracts';

import { isPrivateField, redactPersonalText } from '../../shared/personal-text';

export { redactPersonalText };

const blockedNestedKeys = new Set(['__proto__', 'constructor', 'prototype', 'tags']);
const identityKeys = new Set(['id', 'parentId', 'companyId', 'familyId', 'productLineId', 'applicationId', 'industryId', 'mergedInto', 'projectNo', 'taxonomyId']);

export function safeProjectedId(value: unknown) {
  const parsed = SourceIdSchema.safeParse(value);
  return parsed.success && redactPersonalText(parsed.data) === parsed.data ? parsed.data : '';
}

const sensitiveQueryKey = /^(?:access.?token|auth(?:orization)?|.*(?:password|secret|token|signature|credential)|api.?key|sig|key)$/i;

export function sanitizeSourceUrl(value: string, allowRelative = false): string | null {
  const relative = allowRelative && value.startsWith('/') && !value.startsWith('//');
  try {
    const url = relative ? new URL(value, 'https://example.org') : new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        (relative && url.hostname !== 'example.org') || /[\\\u0000-\u0020]/u.test(value)) return null;
    for (const key of url.searchParams.keys()) if (sensitiveQueryKey.test(key)) return null;
    decodeURIComponent(value);
    return redactPersonalText(value) === value ? value : null;
  } catch {
    return null;
  }
}

function isPrivateFact(value: Json) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'value')) return false;
  return [value.code, value.name].some((label) => typeof label === 'string' && isPrivateField(label));
}

export function sanitizeProjectedValue(value: Json): Json {
  if (typeof value === 'string') return redactPersonalText(value);
  if (Array.isArray(value)) return value.filter((entry) => !isPrivateFact(entry)).map(sanitizeProjectedValue);
  if (value === null || typeof value !== 'object') return value;
  if (isPrivateFact(value)) return null;
  const safe: JsonObject = {};
  for (const [key, entry] of Object.entries(value)) {
    if (blockedNestedKeys.has(key) || isPrivateField(key)) continue;
    if (typeof entry === 'string' && identityKeys.has(key)) {
      safe[key] = safeProjectedId(entry) || null;
    } else if (key === 'taxonomyIds' && Array.isArray(entry)) {
      safe[key] = entry.map(safeProjectedId).filter(Boolean);
    } else if (typeof entry === 'string' && /(?:url$|^website$)/i.test(key)) {
      safe[key] = sanitizeSourceUrl(entry, key === 'siteUrl');
    } else if (key === 'sourceUrls' && Array.isArray(entry)) {
      safe[key] = entry.flatMap((url) => {
        const sanitized = typeof url === 'string' ? sanitizeSourceUrl(url) : null;
        return sanitized ? [sanitized] : [];
      });
    } else {
      safe[key] = sanitizeProjectedValue(entry);
    }
  }
  return safe;
}

export interface OfficeContacts {
  organization?: string;
  agency?: string;
  projectNo?: string;
  officePhone?: string;
  officeEmail?: string;
}
const organizationShape = /^(?=.{2,120}$)[\p{L}\p{N} &·.()'’\-]+(?:有限公司|有限责任公司|集团|公司|中心|研究院|研究所|大学|学院|协会|委员会|采购部|办公室|代理机构|招标代理|Corp\.?|Inc\.?|Ltd\.?|LLC|LLP|Limited|University|Agency|Department|Bureau|Office|Institute|Authority|Association)$/iu;
const officeLine = /^(?:(?:\+86[ -]?)?(?:0(?:10|2[0-9]|[3-9]\d{2})|\(0(?:10|2[0-9]|[3-9]\d{2})\))[ -]?\d{7,8}|(?:400|800)[ -]?\d{3}[ -]?\d{4})(?:[ \t]{0,3}(?:转|ext\.?)[ -]?\d{1,6})?$/iu;
const officeEmail = /^(?:info|office|procurement|purchasing|tender|tenders|bid|bids|sales|support|contact)@([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
const mailboxProvider = /@(?:gmail|outlook|hotmail|yahoo|icloud|qq|foxmail|163|126|sina|mail|protonmail|proton|live|aol|gmx|yandex)\./i;
const projectNumber = /^(?=.*\d)[\p{L}\p{N}][\p{L}\p{N} ._:/()\-]{0,127}$/u;
const labels: Record<string, keyof OfficeContacts> = {
  organization: 'organization', organizationname: 'organization', buyer: 'organization', buyername: 'organization',
  '机构': 'organization', '采购单位': 'organization', '采购人': 'organization', '招标人': 'organization', '办公机构': 'organization',
  agency: 'agency', agencyname: 'agency', '代理机构': 'agency', '招标代理机构': 'agency', '采购代理机构': 'agency',
  projectno: 'projectNo', projectnumber: 'projectNo', '项目号': 'projectNo', '项目编号': 'projectNo', '招标编号': 'projectNo',
  officephone: 'officePhone', officetelephone: 'officePhone', switchboard: 'officePhone',
  '办公电话': 'officePhone', '机构电话': 'officePhone', '总机': 'officePhone',
  officeemail: 'officeEmail', procurementemail: 'officeEmail', '办公邮箱': 'officeEmail', '机构邮箱': 'officeEmail',
};
const personalNameKey = /^(?:name|contact(?:person|name)?|person(?:al)?name|firstname|lastname|fullname|representative|联系人(?:姓名)?|经办人|负责人|姓名)$/u;
const personalRole = /联\s*系\s*人|经办人|负责人|代表人|\b(?:contact(?:[ _-]+person)?|representative)\b/iu;
const roleKeys = new Set(['role', 'contactrole', '角色', '联系人角色']);

function contactFields(entry: unknown): [string, string][] {
  let pairs: [string, unknown][];
  if (typeof entry === 'string') {
    pairs = entry.normalize('NFKC').split(/[\r\n;,，；|]+/).flatMap((line) => {
      const labeled = /^([^:=]{1,32})\s*[:=]\s*(.+)$/u.exec(line.trim());
      return labeled ? [[labeled[1], labeled[2]]] : [];
    });
  } else if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
    pairs = Object.entries(entry);
  } else {
    return [];
  }
  return pairs.flatMap(([label, value]) => {
    if (typeof value !== 'string' || !value.trim()) return [];
    const key = label.normalize('NFKC').replace(/[\s_-]/g, '').toLowerCase();
    return [[key, value.normalize('NFKC').trim()]];
  });
}

function sanitizeContactEntry(fields: [string, string][]): OfficeContacts {
  const safe: OfficeContacts = {};
  const personal = fields.some(([label, value]) =>
    personalNameKey.test(label) || (roleKeys.has(label) && personalRole.test(value)));
  for (const [label, value] of fields) {
    if (!Object.hasOwn(labels, label)) continue;
    const key = labels[label];
    if ((key === 'organization' || key === 'agency') && !safe[key] &&
        organizationShape.test(value) && redactPersonalText(value) === value) {
      safe[key] = value;
    }
    if (key === 'projectNo' && !safe.projectNo && projectNumber.test(value) && safeProjectedId(value)) {
      safe.projectNo = value;
    }
  }

  if (personal || (!safe.organization && !safe.agency)) return safe;
  for (const [label, value] of fields) {
    if (labels[label] === 'officePhone' && !safe.officePhone && officeLine.test(value)) safe.officePhone = value;
    if (labels[label] === 'officeEmail' && !safe.officeEmail && officeEmail.test(value) && !mailboxProvider.test(value)) {
      safe.officeEmail = value.toLowerCase();
    }
  }
  return safe;
}

export function sanitizeTenderContacts(input: unknown): OfficeContacts {
  const entries = Array.isArray(input) ? input : [input];
  let safe: OfficeContacts = {};
  for (const entry of entries) {
    safe = { ...sanitizeContactEntry(contactFields(entry)), ...safe };
  }
  return safe;
}
