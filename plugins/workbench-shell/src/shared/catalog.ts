import organization from '../../../../org/default/organization.json';
import type { ShellBootstrap, WorkbenchDomain } from './registration';
import { isShellPath, pathWithin } from './validation-lite';

const config = organization.shell as {
  groups: typeof organization.shell.groups;
  domains: Record<string, string>;
  landingByRole: Record<string, string>;
};

export const shellOrganization = { ...organization, shell: config };
export const inChinese = organization.locale === 'zh-CN';

export function normalizeEntry(location: string) {
  return location.replace(/^\/(my|workbench|admin)\/(?=[?#]|$)/, '/$1');
}

export function shellLandingEntry(location: string): string | undefined {
  location = normalizeEntry(location);
  const pathWithSearch = location.split('#', 1)[0] ?? '/';
  const pathname = pathWithSearch.split('?', 1)[0] ?? '/';
  if (pathname === '/' || pathname === '/my' || pathname === '/workbench') return pathname;
  if (pathname === '/admin') {
    const params = new URLSearchParams(pathWithSearch.slice(pathname.length));
    if (!params.has('manage') && !params.has('nocobase_admin')) return pathname;
  }
}

export function isBusinessDomain(domain: WorkbenchDomain) {
  return domain.group !== 'personal' && domain.id !== 'my' && !pathWithin(domain.basePath, '/my');
}

// The standalone app can enter a lazy route before its plugin has registered.
export const KNOWN_DOMAIN_ROUTE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  my: 'my',
  hub: 'hub',
  'hub-workbench': 'hub',
  overview: 'hub',
  rd: 'rd',
  plm: 'rd',
  'rd-workbench': 'rd',
  design: 'design',
  platform: 'platform',
  'ontology-workbench': 'platform',
  plan: 'planning',
  planning: 'planning',
  annual: 'planning',
  'planning-workbench': 'planning',
  insights: 'insights',
  'insights-workbench': 'insights',
  qms: 'qms',
  crm: 'crm',
  'crm-workbench': 'crm',
});

export function workbenchScope(location: string, registrations: readonly WorkbenchDomain[]) {
  let best: { id: string; length: number } | undefined;
  for (const domain of registrations) {
    for (const base of [domain.basePath, ...domain.legacyPaths ?? []]) {
      if (pathWithin(location, base) && (!best || base.length > best.length)) {
        best = { id: domain.id, length: base.length };
      }
    }
  }
  if (best) return best.id;
  const segment = /^\/([^/?#]+)(?:[/?#]|$)/.exec(location)?.[1];
  return segment && Object.prototype.hasOwnProperty.call(KNOWN_DOMAIN_ROUTE_ALIASES, segment)
    ? KNOWN_DOMAIN_ROUTE_ALIASES[segment]
    : undefined;
}

export function shellDestination(location: string, session: ShellBootstrap): string {
  const normalized = normalizeEntry(location);
  const entry = shellLandingEntry(location);
  if (entry) {
    const domains = session.domains.filter(isBusinessDomain);
    const home = [session.defaultLandingPath, session.roleLandingPath, '/hub']
      .find(path => domains.some(domain => domain.basePath === path)) ?? domains[0]?.basePath;
    return home ? home + normalized.slice(entry.length) : location;
  }
  if (pathWithin(location, '/admin')) return location;
  return canonicalLocation(location, session.domains);
}

export function canonicalLocation(location: string, domains: readonly WorkbenchDomain[]): string {
  if (!isShellPath(location)) return location;
  for (const domain of domains) {
    const alias = domain.legacyPaths?.find((path) => pathWithin(location, path));
    if (alias) {
      const destination = domain.basePath + location.slice(alias.length);
      if (isShellPath(destination)) return destination;
    }
  }
  return location;
}
