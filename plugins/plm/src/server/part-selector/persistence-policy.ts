import { PART_PROVIDERS, type PartProvider } from '../../shared/part-selector';
import { PartSelectorError } from './db';

export function allowedPersistenceProviders(env: Record<string, string | undefined> = process.env): PartProvider[] {
  const value = env.PART_SELECTOR_CACHE_ALLOWED_PROVIDERS ?? env.PART_SELECTOR_PERSIST_ALLOWED_PROVIDERS ?? '';
  const entries = new Set(value.toLowerCase().split(',').map((provider) => provider.trim()));
  return PART_PROVIDERS.filter((provider) => entries.has(provider));
}

export function requireProviderPersistence(provider: PartProvider, allow: readonly PartProvider[]): void {
  if (!allow.includes(provider)) {
    throw new PartSelectorError(
      403, 'PROVIDER_PERSISTENCE_NOT_AUTHORIZED',
      '该供应商未配置数据留存授权，请手工建单或取得企业授权后启用一键引入',
    );
  }
}
