import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { useAPIClient } from './nocobase-compat';

export const RUNTIME_CONFIG_CACHE_KEY = 'sw.runtime.config.swr.v1';

export interface RuntimeDomainOverride {
  displayName?: string;
  displayTitle?: string;
  shortName?: string;
  order?: number;
  icon?: string;
  enabled?: boolean;
}

export interface RuntimeAssetEntry {
  id: string;
  path: string;
  contentType?: string;
  immutable?: boolean;
  integrity?: string;
  sha256?: string;
  cacheControl?: string;
  source?: string;
}

export interface RuntimeConfig {
  schemaVersion: '1.0.0';
  organizationId: string;
  brandName: string;
  shortName: string;
  locale: string;
  versionFingerprint: string;
  theme: {
    preset: string;
    cssVars: Record<string, string>;
  };
  domains: Record<string, RuntimeDomainOverride>;
  landingByRole: Record<string, string>;
  assets: {
    staticBaseUrl: string;
    manifest: RuntimeAssetEntry[];
    mounts: Record<string, string>;
  };
}

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  schemaVersion: '1.0.0',
  organizationId: 'default',
  brandName: 'Workbench',
  shortName: 'Workbench',
  locale: 'zh-CN',
  versionFingerprint: '0000000000000000',
  theme: { preset: 'default', cssVars: {} },
  domains: {},
  landingByRole: {},
  assets: { staticBaseUrl: '', manifest: [], mounts: {} },
};

const SAFE_CSS_VAR_KEY = /^--[a-z0-9-]+$/;
const UNSAFE_CSS_VAR_VALUE = /[;{}\r\n\0]|url\s*\(|expression\s*\(|<\/|\/\*|\*\//i;
const SAFE_ROOT_RELATIVE_URL = /^\/(?!\/)[A-Za-z0-9._~/%-]+$/;
const SAFE_RELATIVE_ASSET_PATH = /^[A-Za-z0-9._~/%-]+$/;
const UNSAFE_URL_CHARS = /[\s"'<>\\`\x00-\x1f\x7f]/;

interface FaviconSlot {
  mountKeys: readonly string[];
  manifestIds: readonly string[];
  selector: string;
  attrs: Record<string, string>;
}

const FAVICON_SLOTS: readonly FaviconSlot[] = [
  {
    mountKeys: ['faviconSvg', 'favicon'],
    manifestIds: ['favicon-svg', 'favicon'],
    selector: 'link[rel="icon"][type="image/svg+xml"]',
    attrs: { rel: 'icon', type: 'image/svg+xml' },
  },
  {
    mountKeys: ['faviconPng'],
    manifestIds: ['favicon-png'],
    selector: 'link[rel="icon"][type="image/png"][sizes="32x32"]',
    attrs: { rel: 'icon', type: 'image/png', sizes: '32x32' },
  },
  {
    mountKeys: ['faviconIco'],
    manifestIds: ['favicon-ico'],
    selector: 'link[rel="shortcut icon"]',
    attrs: { rel: 'shortcut icon' },
  },
  {
    mountKeys: ['appleTouchIcon'],
    manifestIds: ['apple-touch-icon'],
    selector: 'link[rel="apple-touch-icon"]',
    attrs: { rel: 'apple-touch-icon' },
  },
];

export function sanitizeRuntimeAssetUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  if (UNSAFE_URL_CHARS.test(raw)) return null;
  if (SAFE_ROOT_RELATIVE_URL.test(raw)) {
    return raw;
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0) {
        return raw;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function resolveManifestAssetPath(assetPath: unknown, staticBaseUrl: unknown): string | null {
  if (typeof assetPath !== 'string' || assetPath.length === 0) return null;
  if (UNSAFE_URL_CHARS.test(assetPath)) return null;
  if (assetPath.startsWith('/') || /^https?:\/\//i.test(assetPath)) {
    return sanitizeRuntimeAssetUrl(assetPath);
  }
  if (!SAFE_RELATIVE_ASSET_PATH.test(assetPath)) return null;
  if (typeof staticBaseUrl === 'string' && staticBaseUrl.length > 0 && !UNSAFE_URL_CHARS.test(staticBaseUrl)) {
    const base = staticBaseUrl.replace(/\/+$/, '');
    return sanitizeRuntimeAssetUrl(`${base}/${assetPath}`);
  }
  return null;
}

function resolveFaviconSlotUrl(assets: RuntimeConfig['assets'] | undefined, slot: FaviconSlot): string | null {
  if (!assets || typeof assets !== 'object') return null;
  const mounts = assets.mounts && typeof assets.mounts === 'object' ? assets.mounts : undefined;
  if (mounts) {
    for (const key of slot.mountKeys) {
      if (Object.prototype.hasOwnProperty.call(mounts, key)) {
        const raw = mounts[key];
        if (typeof raw === 'string' && raw.length > 0) {
          return sanitizeRuntimeAssetUrl(raw);
        }
      }
    }
  }
  const manifest = Array.isArray(assets.manifest) ? assets.manifest : undefined;
  if (manifest) {
    for (const id of slot.manifestIds) {
      const entry = manifest.find((item) => item && item.id === id);
      if (entry && typeof entry.path === 'string' && entry.path.length > 0) {
        return resolveManifestAssetPath(entry.path, assets.staticBaseUrl);
      }
    }
  }
  return null;
}

function applyRuntimeFavicons(config: RuntimeConfig, doc: Document): void {
  if (!doc.head) return;
  for (const slot of FAVICON_SLOTS) {
    const href = resolveFaviconSlotUrl(config.assets, slot);
    if (!href) continue;
    let linkEl = doc.head.querySelector(slot.selector) as HTMLLinkElement | null;
    if (!linkEl) {
      linkEl = doc.createElement('link');
      for (const [attr, val] of Object.entries(slot.attrs)) {
        linkEl.setAttribute(attr, val);
      }
      doc.head.appendChild(linkEl);
    }
    linkEl.setAttribute('href', href);
  }
}

function isValidRuntimeConfig(value: unknown): value is RuntimeConfig {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<RuntimeConfig>;
  return (
    candidate.schemaVersion === '1.0.0' &&
    typeof candidate.organizationId === 'string' &&
    typeof candidate.brandName === 'string' &&
    typeof candidate.shortName === 'string' &&
    typeof candidate.locale === 'string' &&
    typeof candidate.versionFingerprint === 'string' &&
    Boolean(candidate.theme && typeof candidate.theme === 'object' && candidate.theme.cssVars && typeof candidate.theme.cssVars === 'object') &&
    Boolean(candidate.domains && typeof candidate.domains === 'object') &&
    Boolean(candidate.landingByRole && typeof candidate.landingByRole === 'object') &&
    Boolean(candidate.assets && typeof candidate.assets === 'object')
  );
}

export function readCachedRuntimeConfig(): RuntimeConfig | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(RUNTIME_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidRuntimeConfig(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCachedRuntimeConfig(config: RuntimeConfig): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(RUNTIME_CONFIG_CACHE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage failures.
  }
}

const RUNTIME_THEME_STYLE_ID = 'sw-runtime-theme';
const RUNTIME_THEME_SCOPE =
  ':root:root :is(.sw-shell-root, .sw-workbench-root, .sw-bootstrap, .sw-hub, .sw-planning, .cry-ins-root, .cry-ont-root)';

export function applyRuntimeConfigToDocument(config: RuntimeConfig, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): string[] {
  if (!doc?.documentElement) return [];
  const root = doc.documentElement;
  const applied: string[] = [];
  const scopedDecls: string[] = [];
  root.setAttribute('data-sw-org', config.organizationId);
  root.setAttribute('data-sw-brand', config.brandName);
  root.setAttribute('data-sw-theme-preset', config.theme.preset);
  root.setAttribute('data-sw-config-fp', config.versionFingerprint);

  let resolvedPrimary: string | undefined;
  let hasExplicitAccent = false;

  for (const [key, value] of Object.entries(config.theme.cssVars)) {
    if (!SAFE_CSS_VAR_KEY.test(key)) continue;
    if (typeof value !== 'string' || value.length === 0 || value.length > 128 || UNSAFE_CSS_VAR_VALUE.test(value)) continue;
    root.style.setProperty(key, value);
    scopedDecls.push(`${key}: ${value};`);
    applied.push(key);
    if (key === '--primary') resolvedPrimary = value;
    if (key === '--sw-accent') hasExplicitAccent = true;
  }

  if (resolvedPrimary && !hasExplicitAccent) {
    scopedDecls.push(`--sw-accent: ${resolvedPrimary};`);
  }

  if (doc.head) {
    let styleEl = doc.getElementById(RUNTIME_THEME_STYLE_ID) as HTMLStyleElement | null;
    if (scopedDecls.length > 0) {
      if (!styleEl) {
        styleEl = doc.createElement('style');
        styleEl.id = RUNTIME_THEME_STYLE_ID;
        doc.head.appendChild(styleEl);
      }
      styleEl.textContent = `${RUNTIME_THEME_SCOPE} { ${scopedDecls.join(' ')} }`;
    } else if (styleEl) {
      styleEl.remove();
    }
    applyRuntimeFavicons(config, doc);
  }

  return applied;
}

export function applyRuntimeConfigToBootstrap(session: ShellBootstrap, config: RuntimeConfig): ShellBootstrap {
  const domainOverrides = config.domains ?? {};
  const mapped: Array<{ domain: WorkbenchDomain; order: number; index: number }> = [];

  session.domains.forEach((domain, index) => {
    const override = domainOverrides[domain.id];
    if (override?.enabled === false) return;
    const resolvedDisplayTitle = override?.displayTitle ?? override?.displayName;
    const nextDomain: WorkbenchDomain = {
      ...domain,
      ...(override?.shortName ? { shortName: override.shortName } : {}),
      ...(resolvedDisplayTitle ? { displayTitle: resolvedDisplayTitle } : {}),
    };
    mapped.push({
      domain: nextDomain,
      order: typeof override?.order === 'number' ? override.order : 1000 + index,
      index,
    });
  });

  mapped.sort((a, b) => a.order - b.order || a.index - b.index);
  const domains = mapped.map((entry) => entry.domain);

  let roleLandingPath = session.roleLandingPath;
  const roles = session.roles ?? [];
  for (const role of roles) {
    const target = config.landingByRole?.[role];
    if (!target) continue;
    const matched = target.startsWith('/')
      ? domains.find((d) => d.basePath === target || target.startsWith(`${d.basePath}/`))
      : domains.find((d) => d.id === target);
    if (matched) {
      roleLandingPath = target.startsWith('/') ? target : matched.basePath;
      break;
    }
  }

  const defaultLandingPath =
    session.preferences.defaultHome && domains.some((d) => d.basePath === session.preferences.defaultHome)
      ? session.preferences.defaultHome
      : roleLandingPath ?? session.defaultLandingPath;

  return {
    ...session,
    domains,
    roleLandingPath,
    defaultLandingPath,
  };
}

const RuntimeConfigContext = createContext<RuntimeConfig>(DEFAULT_RUNTIME_CONFIG);

export function RuntimeConfigProvider({ children }: React.PropsWithChildren) {
  const apiClient = useAPIClient();
  const [config, setConfig] = useState<RuntimeConfig>(() => readCachedRuntimeConfig() ?? DEFAULT_RUNTIME_CONFIG);
  const [reloadTick, setReloadTick] = useState(0);
  const loadedFromServerRef = React.useRef(false);

  useEffect(() => {
    applyRuntimeConfigToDocument(config);
  }, [config]);

  // If the initial anonymous fetch failed transiently, retry once authentication state updates.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onAuthChange = () => {
      if (!loadedFromServerRef.current) {
        setReloadTick((n) => n + 1);
      }
    };
    window.addEventListener('sw:workbench-auth-changed', onAuthChange);
    window.addEventListener('storage', onAuthChange);
    return () => {
      window.removeEventListener('sw:workbench-auth-changed', onAuthChange);
      window.removeEventListener('storage', onAuthChange);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const token = apiClient.auth?.getToken?.();
    void apiClient
      .request<{ data?: unknown }>({
        url: 'workbenchShell:runtimeConfig',
        method: 'get',
        skipAuth: true,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        skipNotify: true,
        signal: controller.signal,
      })
      .then((res) => {
        if (!active) return;
        const next = res.data?.data;
        if (!isValidRuntimeConfig(next)) return;
        loadedFromServerRef.current = true;
        writeCachedRuntimeConfig(next);
        setConfig((prev) => (prev.versionFingerprint === next.versionFingerprint ? prev : next));
      })
      .catch(() => {
        // Keep cached or neutral default config on transient errors; allow retry on auth change.
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiClient, reloadTick]);

  const value = useMemo(() => config, [config]);
  return <RuntimeConfigContext.Provider value={value}>{children}</RuntimeConfigContext.Provider>;
}

export function useRuntimeConfig(): RuntimeConfig {
  return useContext(RuntimeConfigContext);
}
