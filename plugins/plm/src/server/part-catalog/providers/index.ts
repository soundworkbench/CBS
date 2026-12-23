import { createHash, randomBytes } from 'node:crypto';
import { nonnegativeInteger, object, objects } from '../../part-selector/projection';
import { Provider, type CatalogProvider, type ProviderResult } from './types';
import { mapProduct } from './mapping';
export type { CatalogProvider, ProviderName } from './types';

const apiHosts = ['api.digikey.com','sandbox-api.digikey.com','api.mouser.com','api.lcsc.com'] as const;
function endpoint(host: typeof apiHosts[number], path: string) {
  const url = new URL(path, 'https://' + host);
  if (!apiHosts.includes(host) || url.hostname !== host || url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new Error('目录接口地址无效');
  }
  return url;
}

export function mouserSearchEndpoint(kind: 'keyword' | 'partnumber') {
  return endpoint('api.mouser.com', '/api/v1/search/' + kind);
}

export class DigiKeyV4Provider extends Provider implements CatalogProvider {
  readonly name = 'digikey_v4';
  constructor(env: NodeJS.ProcessEnv = process.env, http?: ConstructorParameters<typeof Provider>[1],
    private now: () => number = Date.now) { super(env, http); }
  get configured() { return !!(this.env.DIGIKEY_CLIENT_ID?.trim() && this.env.DIGIKEY_CLIENT_SECRET?.trim()); }
  get scope(): 'sandbox-api.digikey.com' | 'api.digikey.com' { return this.env.DIGIKEY_SANDBOX === 'true' ? 'sandbox-api.digikey.com' : 'api.digikey.com'; }
  private token?: { value: string; expires: number };
  private pending?: Promise<string>;
  private async authorize() {
    const body = new URLSearchParams({ grant_type: 'client_credentials',
      client_id: this.env.DIGIKEY_CLIENT_ID!.trim(), client_secret: this.env.DIGIKEY_CLIENT_SECRET!.trim() });
    const { data } = await this.call(endpoint(this.scope, '/v1/oauth2/token'),
      { 'Content-Type': 'application/x-www-form-urlencoded' }, body.toString());
    const expiresIn = nonnegativeInteger(data?.expires_in);
    if (typeof data?.access_token !== 'string' || !/^[A-Za-z0-9._~+\/=\-]{1,4096}$/.test(data.access_token) || !expiresIn) {
      throw new Error('目录认证失败');
    }
    this.token = { value: data.access_token, expires: this.now() + Math.max(0, expiresIn - 30) * 1000 };
    return this.token.value;
  }
  // Keep variations available for the selector without storing prices in the engineering catalog.
  async searchProducts(query: string, etag?: string) {
    if (!this.configured) return { products: [], etag: undefined, unchanged: false };
    const token = this.token && this.token.expires > this.now() ? this.token.value
      : await (this.pending ??= this.authorize().finally(() => { this.pending = undefined; }));
    const res = await this.call(endpoint(this.scope, '/products/v4/search/keyword'), {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
      'X-DIGIKEY-Client-Id': this.env.DIGIKEY_CLIENT_ID!.trim(), 'X-DIGIKEY-Locale-Site': 'US',
      'X-DIGIKEY-Locale-Language': 'en', 'X-DIGIKEY-Locale-Currency': 'USD',
    }, JSON.stringify({ Keywords: query, Limit: 10 }), etag);
    if (res.data && !res.data.Product && !Array.isArray(res.data.Products)) throw new Error('目录响应格式无效');
    const products = res.data?.Product ? [object(res.data.Product)] : objects(res.data?.Products);
    return { products, etag: res.etag, unchanged: !res.data };
  }
  async search(query: string, etag?: string): Promise<ProviderResult> {
    const { products, etag: tag, unchanged } = await this.searchProducts(query, etag);
    return { items: products.map(row => mapProduct(this.name, row)), etag: tag, unchanged };
  }
}

export class MouserProvider extends Provider implements CatalogProvider {
  readonly name = 'mouser';
  get configured() { return !!this.env.MOUSER_API_KEY?.trim(); }
  async search(query: string, etag?: string): Promise<ProviderResult> {
    return this.batch([query], etag);
  }
  async batch(queries: string[], etag?: string): Promise<ProviderResult> {
    if (!this.configured) return { items: [] };
    if (!queries.length || queries.length > 50 || queries.some(q => !q || q.includes('|'))) throw new Error('批次无效');
    const items = [];
    let responseTag;
    // SearchByPartRequest accepts ten pipe-separated numbers per HTTP request.
    for (let offset = 0; offset < queries.length; offset += 10) {
      const chunk = queries.slice(offset, offset + 10);
      const keyword = chunk.length === 1 && /\s/.test(chunk[0]);
      const url = mouserSearchEndpoint(keyword ? 'keyword' : 'partnumber');
      url.searchParams.set('apiKey', this.env.MOUSER_API_KEY!);
      const body = keyword ? { SearchByKeywordRequest: { keyword: chunk[0], records: 10, startingRecord: 0 } }
        : { SearchByPartRequest: { mouserPartNumber: chunk.join('|'), partSearchOptions: '' } };
      const res = await this.call(url, { 'Content-Type': 'application/json' }, JSON.stringify(body),
        queries.length === 1 ? etag : undefined);
      if (!res.data) return { items: [], unchanged: true, etag };
      if (objects(res.data.Errors).length) throw new Error('目录查询失败');
      items.push(...objects(object(res.data.SearchResults).Parts).map(row => mapProduct(this.name, row)));
      responseTag = res.etag;
    }
    return { items, etag: queries.length === 1 ? responseTag : undefined };
  }
}

export class LcscProvider extends Provider implements CatalogProvider {
  readonly name = 'lcsc';
  get configured() { return !!(this.env.LCSC_APP_KEY?.trim() && this.env.LCSC_APP_SECRET?.trim()); }
  // SHA-1 is available only for an explicitly selected legacy integration.
  constructor(env: NodeJS.ProcessEnv = process.env, http?: ConstructorParameters<typeof Provider>[1],
    private algorithm: 'sha1' | 'sha256' = 'sha256') { super(env, http); }
  async search(keyword: string, etag?: string): Promise<ProviderResult> {
    if (!this.configured) return { items: [] };
    const key = this.env.LCSC_APP_KEY!, nonce = randomBytes(8).toString('hex');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const query = new URLSearchParams({ currency: 'USD', inStockOnly: 'false', keyword, limit: '10',
      offset: '1', returnInformation: 'All' }).toString().replaceAll('%7E','~').replaceAll('*','%2A');
    const signature = createHash(this.algorithm).update(
      `key=${key}&nonce=${nonce}&secret=${this.env.LCSC_APP_SECRET}&timestamp=${timestamp}&${query}`).digest('hex');
    const url = endpoint('api.lcsc.com','/rest/api/agent/product/v1/keywordsearch?' + query);
    const res = await this.call(url, { key, nonce, timestamp, signature, 'Content-Type': 'application/json' }, undefined, etag);
    if (!res.data) return { items: [], unchanged: true, etag };
    if (Number(res.data.code) !== 200 || res.data.success === false) throw new Error('目录查询失败');
    return { items: objects(object(res.data.result).products).map(row => mapProduct(this.name, row)), etag: res.etag };
  }
}
