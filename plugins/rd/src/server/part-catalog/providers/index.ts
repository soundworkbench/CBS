import { createHash, randomBytes } from 'node:crypto';
import { object, objects } from '../../part-selector/projection';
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

export class DigiKeyV4Provider extends Provider implements CatalogProvider {
  readonly name = 'digikey_v4';
  get configured() { return !!(this.env.DIGIKEY_CLIENT_ID?.trim() && this.env.DIGIKEY_CLIENT_SECRET?.trim()); }
  get scope(): 'sandbox-api.digikey.com' | 'api.digikey.com' { return this.env.DIGIKEY_SANDBOX === 'true' ? 'sandbox-api.digikey.com' : 'api.digikey.com'; }
  private token?: { value: string; expires: number };
  private pending?: Promise<string>;
  private async authorize() {
    const body = new URLSearchParams({ grant_type: 'client_credentials',
      client_id: this.env.DIGIKEY_CLIENT_ID!, client_secret: this.env.DIGIKEY_CLIENT_SECRET! });
    const { data } = await this.call(endpoint(this.scope, '/v1/oauth2/token'),
      { 'Content-Type': 'application/x-www-form-urlencoded' }, body.toString());
    if (!data || typeof data.access_token !== 'string' || !data.access_token) throw new Error('目录认证失败');
    this.token = { value: data.access_token, expires: Date.now() + (Number(data.expires_in) - 30) * 1000 };
    return this.token.value;
  }
  async search(query: string, etag?: string): Promise<ProviderResult> {
    if (!this.configured) return { items: [] };
    const token = this.token && this.token.expires > Date.now() ? this.token.value
      : await (this.pending ??= this.authorize().finally(() => { this.pending = undefined; }));
    const res = await this.call(endpoint(this.scope, '/products/v4/search/keyword'), {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
      'X-DIGIKEY-Client-Id': this.env.DIGIKEY_CLIENT_ID!, 'X-DIGIKEY-Locale-Site': 'US',
      'X-DIGIKEY-Locale-Language': 'en', 'X-DIGIKEY-Locale-Currency': 'USD',
    }, JSON.stringify({ Keywords: query, Limit: 10 }), etag);
    const products = res.data?.Product ? [object(res.data.Product)] : objects(res.data?.Products);
    return { items: products.map(row => mapProduct(this.name, row)), etag: res.etag, unchanged: !res.data };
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
      const url = endpoint('api.mouser.com', '/api/v1/search/' + (keyword ? 'keyword' : 'partnumber'));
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
