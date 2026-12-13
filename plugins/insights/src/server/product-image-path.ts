import { dataHost, mediaHost } from './organization';

export const DATA_API_PATH = '/api/data/v1';
export const ALLOWED_HOSTS = Object.freeze([dataHost]);
const imageHosts = new Set([...ALLOWED_HOSTS, mediaHost]);

export function approvedDataUrl(value: string, hosts: ReadonlySet<string> = imageHosts) {
  if (!/^https:\/\//i.test(value) || /[\\\u0000-\u0020?#]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return hosts.has(url.hostname) && !url.port && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export const mediaFields = {
  logo: ['logoUrl', 'brandLogoUrl'],
  sourceLogo: ['sourceLogoUrl', 'logoUrl', 'brandLogoUrl'],
  cover: ['thumbnailUrl', 'coverUrl', 'videoThumbnailUrl', 'imageUrl'],
} as const;
export type MediaKind = keyof typeof mediaFields;

function entityImagePath(value: unknown, id: string, route: string, allowStoredPath: boolean) {
  if (typeof value !== 'string' || id === '.' || id === '..') return null;
  const expected = DATA_API_PATH + '/' + route.replace(':id', () => encodeURIComponent(id));
  if (allowStoredPath && value === expected) return expected;
  const url = approvedDataUrl(value);
  const rawPath = /^https:\/\/[^/]+(\/.*)$/i.exec(value)?.[1];
  return url?.pathname === expected && rawPath === expected ? expected : null;
}

export function productImagePath(value: unknown, id: string, allowStoredPath = false) {
  return entityImagePath(value, id, 'products/:id/image', allowStoredPath);
}

const mediaRoutes: Record<MediaKind, string[]> = {
  logo: ['companies/:id/logo'],
  sourceLogo: ['news/:id/logo', 'news/:id/source-logo'],
  cover: ['news/:id/thumbnail', 'news/:id/cover', 'news/:id/image'],
};

export function mediaImagePath(kind: MediaKind, payload: Record<string, unknown>, id: string, allowStoredPath = false) {
  for (const field of mediaFields[kind]) {
    for (const route of mediaRoutes[kind]) {
      const path = entityImagePath(payload[field], id, route, allowStoredPath);
      if (path) return path;
    }
  }
  return null;
}

export const mediaSection = (kind: MediaKind) => kind === 'logo' ? 'companies' : 'news';
