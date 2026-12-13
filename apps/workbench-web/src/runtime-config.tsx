import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { useAPIClient } from './nocobase-compat';

export const RUNTIME_CONFIG_CACHE_KEY = 'sw.runtime.config.swr.v1';

export interface RuntimeDomainOverride {
  displayName?: string;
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

export function applyRuntimeConfigToDocument(config: RuntimeConfig, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): string[] {
  if (!doc?.documentElement) return [];
  const root = doc.documentElement;
  const applied: string[] = [];
  root.setAttribute('data-sw-org', config.organizationId);
  root.setAttribute('data-sw-brand', config.brandName);
  root.setAttribute('data-sw-theme-preset', config.theme.preset);
  root.setAttribute('data-sw-config-fp', config.versionFingerprint);

  for (const [key, value] of Object.entries(config.theme.cssVars)) {
    if (!SAFE_CSS_VAR_KEY.test(key)) continue;
    if (typeof value !== 'string' || value.length === 0 || value.length > 128 || UNSAFE_CSS_VAR_VALUE.test(value)) continue;
    root.style.setProperty(key, value);
    applied.push(key);
  }
  return applied;
}

export function applyRuntimeConfigToBootstrap(session: ShellBootstrap, config: RuntimeConfig): ShellBootstrap {
  const domainOverrides = config.domains ?? {};
  const mapped: Array<{ domain: WorkbenchDomain; order: number; index: number }> = [];

  session.domains.forEach((domain, index) => {
    const override = domainOverrides[domain.id];
    if (override?.enabled === false) return;
    const nextDomain: WorkbenchDomain = {
      ...domain,
      ...(override?.shortName ? { shortName: override.shortName } : {}),
      ...(override?.displayName ? { displayTitle: override.displayName } : {}),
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

  useEffect(() => {
    applyRuntimeConfigToDocument(config);
  }, [config]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void apiClient
      .request<{ data?: unknown }>({
        url: 'workbenchShell:runtimeConfig',
        method: 'get',
        skipAuth: true,
        skipNotify: true,
        signal: controller.signal,
      })
      .then((res) => {
        if (!active) return;
        const next = res.data?.data;
        if (!isValidRuntimeConfig(next)) return;
        writeCachedRuntimeConfig(next);
        setConfig((prev) => (prev.versionFingerprint === next.versionFingerprint ? prev : next));
      })
      .catch(() => {
        // Keep cached or neutral default config on transient errors.
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiClient]);

  const value = useMemo(() => config, [config]);
  return <RuntimeConfigContext.Provider value={value}>{children}</RuntimeConfigContext.Provider>;
}

export function useRuntimeConfig(): RuntimeConfig {
  return useContext(RuntimeConfigContext);
}
