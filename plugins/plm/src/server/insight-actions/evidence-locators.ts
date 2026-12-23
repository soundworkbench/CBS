import { createHash } from 'node:crypto';
import { INSIGHT_ALLOWED_SECTIONS, type InsightAllowedSection } from '../../shared/insight-actions/index';
import { validateSafeSourceUrl } from '../intel-intake/ssrf-guard';
import { hasInlinePii, hasPeoplePath } from './payload-guards';

export const INSIGHT_EVIDENCE_ORIGINS = ['https://insights.example.com', 'https://insights.example.org'] as const;
export const INSIGHT_EVIDENCE_HOSTS = ['insights.example.com', 'insights.example.org'] as const;
type EvidenceSection = InsightAllowedSection | 'rd_intel_signals' | 'internal_rma';
const SYSTEM_ID = /^(NEWS|TND|TENDER|PRD|PROD|EXH|IND|APP|CMP|TAX|RMA)[-_](?:\d{1,12}|\d{4}[-_]\d{1,8})$/;
const NUMBER_ID = /^\d{1,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTICLE_CUID = /^(?=[a-z0-9]*[0-9])[a-z][a-z0-9]{23,24}$/;
// Source values emitted by the upstream tender registry and supported historical collectors.
const OVERSEAS_SOURCES = new Set([
  'austender', 'bkms', 'bzp', 'canadabuys', 'chilecompra', 'contracts-finder', 'doffin',
  'find-a-tender', 'japan-portal', 'jetro', 'pncp', 'sam', 'secop-i', 'secop-ii',
  'simap', 'ted', 'tenderned', 'usaspending', 'worldbank',
]);
const LEGACY_OVERSEAS_SOURCES = new Set([
  'adb', 'au', 'bid', 'ca', 'cn', 'de', 'eib', 'eu', 'fr', 'global', 'gov', 'in', 'jp', 'kr', 'sg', 'uk', 'ungm', 'us',
]);
const OVERSEAS_TENDER_ID = /^overseas:([a-z-]+):([A-Za-z0-9._:/%+ -]{1,500})$/;
const COMPOUND_PRODUCT_ID = /^(?:catalog:(?:(?:cn|en|jbrain|payload):)?[A-Za-z0-9][A-Za-z0-9._+-]{0,127}|competitor:CP-[A-Z0-9+-]{1,128}|collector:[a-f0-9]{64})$/;
const COMPANY_ID = /^C-[A-Z0-9][A-Z0-9-]{0,79}$/;
const INDUSTRY_NODE_ID = /^I\d+(?:\.\d+)*$/;
const APPLICATION_NODE_ID = /^A\d+(?:\.\d+)*$/;
const TAXONOMY_CODE = /^(?:L\d+|(?:DA|EL|IM|NO|OT|SE)\.\d+|SM-A\d+(?:_\d+)*-I\d+(?:_\d+)*)$/;
// Exhibition IDs use the curated upstream series and a four-digit edition year.
const EXHIBITION_SERIES = new Set([
  'adipec', 'aes-nashville', 'aes-show', 'amts', 'atc-shanghai', 'battery-show-asia',
  'battery-show-europe', 'battery-show-na', 'cimet', 'cmie', 'hannover-messe', 'icsv',
  'imac', 'internoise', 'maintenance-munich', 'miconex', 'nac-china', 'preventica-lyon',
  'sae-nvc', 'sensor-test', 'smrp', 'sps', 'testing-expo-china', 'testing-expo-europe',
  'testing-expo-india', 'testing-expo-na',
]);
const LEGACY_REF = /^ref:[a-f0-9]{8}$/;
const SCOPED_REF = /^ref:([a-z_]+)-[a-f0-9]{10}$/;
const SYSTEM_PREFIXES: Partial<Record<EvidenceSection, readonly string[]>> = {
  news: ['NEWS'],
  tenders: ['TND', 'TENDER'],
  products: ['PRD', 'PROD'],
  exhibitions: ['EXH'],
  industries: ['IND'],
  applications: ['APP'],
  companies: ['CMP'],
  taxonomy: ['TAX'],
  internal_rma: ['RMA'],
};
const WEB_DETAIL_ROUTES: Partial<Record<InsightAllowedSection, string>> = {
  news: 'items',
  products: 'products/models',
  tenders: 'tenders',
  companies: 'companies',
  exhibitions: 'exhibitions',
};

export function readSourceId(value: unknown, section?: EvidenceSection): string | null {
  const id = typeof value === 'string' ? value
    : typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : '';
  if (!id || id.length > 576 || id !== id.trim() || hasInlinePii(id)) return null;
  if (isDetailId(id, section) || isSectionSourceId(id, section)) return id;
  const prefix = SYSTEM_ID.exec(id)?.[1];
  return prefix && (!section || SYSTEM_PREFIXES[section]?.includes(prefix)) ? id : null;
}

function isDetailId(id: string, section?: EvidenceSection): boolean {
  return NUMBER_ID.test(id) || UUID.test(id) ||
    ((section === 'news' || section === 'tenders') && ARTICLE_CUID.test(id));
}

function isSectionSourceId(id: string, section?: EvidenceSection): boolean {
  if (section === 'products') return COMPOUND_PRODUCT_ID.test(id);
  if (section === 'companies') return COMPANY_ID.test(id);
  if (section === 'industries') return INDUSTRY_NODE_ID.test(id) || /^CI(?:-[a-z0-9]+)+$/.test(id);
  if (section === 'applications') return APPLICATION_NODE_ID.test(id) || /^CA(?:-[a-z0-9]+)+$/.test(id);
  if (section === 'taxonomy') return INDUSTRY_NODE_ID.test(id) || APPLICATION_NODE_ID.test(id) || TAXONOMY_CODE.test(id);
  if (section === 'exhibitions') {
    const series = /^([a-z0-9-]+)-(?:20\d{2}|2100)$/.exec(id)?.[1];
    return series !== undefined && EXHIBITION_SERIES.has(series);
  }
  if (section !== 'tenders') return false;
  const [, source, procedureId] = OVERSEAS_TENDER_ID.exec(id) ?? [];
  if (!source || !procedureId) return false;
  return OVERSEAS_SOURCES.has(source) ? /[A-Za-z0-9]/.test(procedureId)
    : LEGACY_OVERSEAS_SOURCES.has(source) && NUMBER_ID.test(procedureId);
}

export function hasPublicEvidenceUrl(value: unknown): boolean {
  try {
    const checked = validateSafeSourceUrl(value);
    if (!checked) return false;
    const url = new URL(checked);
    return (url.pathname !== '/' || !!url.search) && !hasPeoplePath(url.pathname);
  } catch {
    return false;
  }
}

function evidencePath(section: InsightAllowedSection, id: string): string | null {
  const route = WEB_DETAIL_ROUTES[section];
  return route && isDetailId(id, section) ? `/${route}/${encodeURIComponent(id)}` : null;
}

export function canonicalEvidenceUrl(section: InsightAllowedSection, sourceId: string): string | null {
  const id = readSourceId(sourceId, section);
  const path = id && evidencePath(section, id);
  return path ? new URL(path, INSIGHT_EVIDENCE_ORIGINS[0]).href : null;
}

export function projectEvidenceLocator(
  section: EvidenceSection,
  rawId: unknown,
  rawUrl: unknown,
): { entityId: string; url: string | null } | null {
  if (typeof rawId === 'string' && rawUrl == null && rawId === rawId.trim() &&
      (LEGACY_REF.test(rawId) || SCOPED_REF.exec(rawId)?.[1] === section)) {
    return { entityId: rawId, url: null };
  }
  const id = readSourceId(rawId, section);
  const publicSection = INSIGHT_ALLOWED_SECTIONS.find((value) => value === section);
  if (id && publicSection) {
    const path = evidencePath(publicSection, id);
    const legacyPath = `/${publicSection}/${encodeURIComponent(id)}`;
    if (path && INSIGHT_EVIDENCE_ORIGINS.some((origin) =>
      [path, legacyPath, `/api/data/v1${legacyPath}`].some((route) => rawUrl === new URL(route, origin).href)
    )) {
      return { entityId: id, url: new URL(path, INSIGHT_EVIDENCE_ORIGINS[0]).href };
    }
  }
  if (id && !publicSection && rawUrl == null) return { entityId: id, url: null };

  const source = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;
  const locator = typeof rawUrl === 'string' ? rawUrl : null;
  if (source === null && locator === null) return null;
  const identity = id && !isDetailId(id, section) ? [section, id] : [section, source, locator];
  const digest = createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 10);
  return { entityId: `ref:${section}-${digest}`, url: null };
}
