import type { Http } from '../../plm-media/https';
import { directHttps, CatalogRateLimit } from '../../plm-media/https';
import { object } from '../../part-selector/projection';
import type { CatalogItem } from './mapping';

export type ProviderName = 'digikey_v4' | 'mouser' | 'lcsc';
export interface CatalogProvider {
  name: ProviderName;
  configured: boolean;
  scope?: string;
  search(query: string, etag?: string): Promise<ProviderResult>;
}
export type ProviderResult = { items: CatalogItem[]; etag?: string; unchanged?: boolean };

export abstract class Provider {
  protected pauseUntil = 0;
  constructor(protected env: NodeJS.ProcessEnv = process.env, protected http: Http = directHttps) {}
  protected async call(url: URL, headers: Record<string,string>, body?: string, etag?: string) {
    if (this.pauseUntil > Date.now()) throw new CatalogRateLimit('目录额度用尽');
    if (etag) headers['If-None-Match'] = etag;
    const response = await this.http(url, { headers, body, limit: 2 * 1024 * 1024 });
    const get = (key: string) => Object.entries(response.headers).find(([k]) => k.toLowerCase() === key)?.[1];
    if (response.status === 429 || response.status === 430 || get('x-ratelimit-remaining') === '0') {
      const reset = Number(get('x-ratelimit-reset'));
      const seconds = reset > 1e9 ? reset - Date.now() / 1000 : reset;
      this.pauseUntil = Date.now() + (Number(get('retry-after')) || seconds || 86400) * 1000;
    }
    if (response.status === 429 || response.status === 430) throw new CatalogRateLimit('目录额度用尽');
    if (response.status === 304 && etag) return { data: null, etag };
    if (response.status !== 200) throw new Error('目录请求失败');
    return { data: object(JSON.parse(response.bytes.toString('utf8'))), etag: get('etag') };
  }
}
